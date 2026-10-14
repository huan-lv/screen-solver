export type OcrBlock = {
  text: string;
  confidence?: number;
  left?: number;
  top?: number;
  width?: number;
  height?: number;
};

export type OcrResult = {
  /** 保留供应商按阅读顺序返回的原始文本，供搜题流程直接使用。 */
  text: string;
  /** 仅在“提取文字”时使用的版面坐标，用于恢复视觉行。 */
  blocks: OcrBlock[];
};

/** 限制不可信 OCR 输出，避免超大文本进入 renderer 或 AI 请求。 */
export const MAX_OCR_TEXT_CHARS = 100_000;
const MAX_OCR_BLOCKS = 20_000;

/** 只接受有限数字，并过滤明显异常的坐标或置信度。 */
function finiteCoordinate(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  // 坐标只用于版面重建。对本地 OCR 返回的离谱数值直接忽略，避免它们
  // 穿过 IPC 继续污染 renderer 状态。
  return Math.abs(value) <= 10_000_000 ? value : undefined;
}

/** 截断并规范化单个 OCR block，保留可用的文本和版面元数据。 */
function normalizeBlock(block: OcrBlock, remaining: number): OcrBlock | null {
  const text = block.text.slice(0, remaining);
  if (!text) return null;
  const normalized: OcrBlock = { text };
  const confidence = finiteCoordinate(block.confidence);
  if (confidence !== undefined) {
    normalized.confidence = Math.max(0, Math.min(1, confidence));
  }
  for (const key of ["left", "top", "width", "height"] as const) {
    const value = finiteCoordinate(block[key]);
    if (value !== undefined) normalized[key] = value;
  }
  return normalized;
}

/**
 * 限制 OCR 结果的总文本量和 block 数量。
 *
 * 百度、本地 Python 服务都属于外部边界，即使服务运行在本机，也不能假设
 * 返回值永远符合 TypeScript 类型。这里统一做运行时收敛，供所有上层流程复用。
 */
export function limitOcrResult(result: OcrResult): OcrResult {
  const text = typeof result.text === "string"
    ? result.text.slice(0, MAX_OCR_TEXT_CHARS)
    : "";
  let remaining = MAX_OCR_TEXT_CHARS;
  const blocks: OcrBlock[] = [];

  for (const block of Array.isArray(result.blocks)
    ? result.blocks.slice(0, MAX_OCR_BLOCKS)
    : []) {
    if (remaining <= 0) break;
    if (!isOcrBlock(block)) continue;
    const normalized = normalizeBlock(block, remaining);
    if (!normalized) continue;
    blocks.push(normalized);
    remaining -= normalized.text.length;
  }

  return { text, blocks };
}

/** 判断未知值是否至少具备 OCR block 所需的文本字段。 */
function isOcrBlock(value: unknown): value is OcrBlock {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as OcrBlock).text === "string"
  );
}

/** 将任意供应商返回值转换为安全的 OcrResult，异常结构按空结果处理。 */
export function toOcrResult(value: unknown): OcrResult {
  if (typeof value !== "object" || value === null) {
    return { text: "", blocks: [] };
  }

  const result = value as { text?: unknown; blocks?: unknown };
  return limitOcrResult({
    text: typeof result.text === "string" ? result.text : "",
    blocks: Array.isArray(result.blocks)
      ? result.blocks.filter(isOcrBlock)
      : [],
  });
}
