import type { OcrBlock } from "./types";

type PositionedBlock = OcrBlock & {
  left: number;
  top: number;
  width: number;
  height: number;
};

type VisualLine = {
  text: string;
  left: number;
  top: number;
};

const ASCII_WORD = /[A-Za-z0-9]/;
// 版面重建需要把每个 block 与已有视觉行比较。限制数量，避免异常本地 OCR
// 结果把这个有意保持简单的启发式算法拖成 O(n²) 主进程卡顿；结果过密时
// 退回供应商已经提供的阅读顺序文本。
const MAX_LAYOUT_BLOCKS = 4_000;

/** 判断坐标是否为有限数字。 */
function isFiniteNumber(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** 判断 block 是否具备恢复视觉行所需的完整几何信息。 */
function hasLayout(block: OcrBlock): block is PositionedBlock {
  return (
    isFiniteNumber(block.left) &&
    isFiniteNumber(block.top) &&
    isFiniteNumber(block.width) &&
    isFiniteNumber(block.height) &&
    block.width > 0 &&
    block.height > 0
  );
}

/** 计算一组数字的中位数，用于降低单个异常框对行高估计的影响。 */
function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

/**
 * 尽量保持识别内容原样。
 *
 * 只有当前后片段都是英文或数字时才补一个空格，避免把两个英文单词或
 * 数字拼成一个词；中文、标点和原有换行不做语义改写。
 */
function joinFragments(before: string, after: string): string {
  const left = before.replace(/[ \t]+$/g, "");
  const right = after.replace(/^[ \t]+/g, "");

  if (!left || !right) return `${left}${right}`;

  const leftLast = left[left.length - 1];
  const rightFirst = right[0];
  return ASCII_WORD.test(leftLast) && ASCII_WORD.test(rightFirst)
    ? `${left} ${right}`
    : `${left}${right}`;
}

/**
 * 按 block 的垂直中心把文字归并为视觉行，再按从左到右拼接每一行。
 *
 * 这里的“行”只依据 OCR 返回的几何坐标恢复，不尝试猜测句意，也不生成
 * 标点；因此适合复制 OCR 结果，而不是把文本改写成 AI 认为更通顺的句子。
 */
function toVisualLines(blocks: PositionedBlock[]): VisualLine[] {
  const ordered = [...blocks].sort(
    (a, b) => a.top - b.top || a.left - b.left,
  );
  const typicalHeight = median(ordered.map((block) => block.height));
  const rowTolerance = Math.max(4, typicalHeight * 0.45);
  const rows: PositionedBlock[][] = [];

  for (const block of ordered) {
    const blockCenter = block.top + block.height / 2;
    const row = rows.find((candidate) => {
      const center = median(
        candidate.map((item) => item.top + item.height / 2),
      );
      return Math.abs(blockCenter - center) <= rowTolerance;
    });

    if (row) {
      row.push(block);
    } else {
      rows.push([block]);
    }
  }

  return rows
    .map((row) => {
      const fragments = [...row].sort((a, b) => a.left - b.left);
      const left = Math.min(...fragments.map((block) => block.left));
      const top = Math.min(...fragments.map((block) => block.top));

      return {
        text: fragments.reduce(
          (line, block) => joinFragments(line, block.text.trim()),
          "",
        ),
        left,
        top,
      };
    })
    .filter((line) => line.text.length > 0)
    .sort((a, b) => a.top - b.top || a.left - b.left);
}

/** 把恢复出的视觉行按换行符连接成可复制文本。 */
function formatWithLayout(blocks: PositionedBlock[]): string {
  return toVisualLines(blocks)
    .map((line) => line.text)
    .join("\n");
}

/**
 * 对没有几何坐标的供应商结果，保留其阅读顺序和已有换行。
 *
 * 没有位置数据时无法可靠区分“视觉换行”和“段落换行”，因此只做换行符
 * 统一与多空行收敛，不猜测相邻行是否应该合并。
 */
function formatWithoutLayout(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * 生成“提取文字”使用的文本。
 *
 * 有完整坐标时按视觉行重建；只要存在缺失坐标或 block 数量异常，就使用
 * 安全的 fallback，保证读取失败不会破坏原始 OCR 结果。
 */
export function formatExtractedText(
  blocks: OcrBlock[],
  fallbackText: string,
): string {
  const nonEmptyBlocks = blocks.filter((block) => block.text.trim().length > 0);
  const positionedBlocks = nonEmptyBlocks.filter(hasLayout);
  const safeFallback =
    fallbackText || nonEmptyBlocks.map((block) => block.text).join("\n");
  if (positionedBlocks.length > MAX_LAYOUT_BLOCKS) {
    return formatWithoutLayout(safeFallback);
  }
  return positionedBlocks.length === nonEmptyBlocks.length && positionedBlocks.length > 0
    ? formatWithLayout(positionedBlocks)
    : formatWithoutLayout(safeFallback);
}
