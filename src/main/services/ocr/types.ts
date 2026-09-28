export type OcrBlock = {
  text: string;
  confidence?: number;
  left?: number;
  top?: number;
  width?: number;
  height?: number;
};

export type OcrResult = {
  /** Raw provider output, kept for the existing search flow. */
  text: string;
  /** Layout metadata used only when the user extracts text for copying. */
  blocks: OcrBlock[];
};

function isOcrBlock(value: unknown): value is OcrBlock {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as OcrBlock).text === "string"
  );
}

export function toOcrResult(value: unknown): OcrResult {
  if (typeof value !== "object" || value === null) {
    return { text: "", blocks: [] };
  }

  const result = value as { text?: unknown; blocks?: unknown };
  return {
    text: typeof result.text === "string" ? result.text : "",
    blocks: Array.isArray(result.blocks)
      ? result.blocks.filter(isOcrBlock)
      : [],
  };
}
