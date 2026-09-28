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

function isFiniteNumber(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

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

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

/**
 * Keep recognized content untouched. A space is added only between two ASCII
 * word fragments, where omitting it would join English words or numbers.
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

function formatWithLayout(blocks: PositionedBlock[]): string {
  return toVisualLines(blocks)
    .map((line) => line.text)
    .join("\n");
}

/**
 * Providers without geometry already return text in reading order. Preserve
 * those line breaks instead of guessing which adjacent lines should be merged.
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

export function formatExtractedText(
  blocks: OcrBlock[],
  fallbackText: string,
): string {
  const nonEmptyBlocks = blocks.filter((block) => block.text.trim().length > 0);
  const positionedBlocks = nonEmptyBlocks.filter(hasLayout);
  return positionedBlocks.length === nonEmptyBlocks.length && positionedBlocks.length > 0
    ? formatWithLayout(positionedBlocks)
    : formatWithoutLayout(fallbackText);
}
