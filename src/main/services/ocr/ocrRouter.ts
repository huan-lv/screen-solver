/**
 * OCR 三层降级路由器
 *
 * Tier 1 — 百度 OCR API（云端，~98% 准确率，需联网）
 * Tier 2 — PaddleOCR（本地，~95% 准确率，需 Python 3.11）
 * Tier 3 — EasyOCR（本地兜底，~85% 准确率，兼容性最好）
 */

import { baiduOCR } from "./baiduOcr";
import { paddleOCR, startPaddleOCR } from "./paddleOcr";
import { recognize as easyOCR, startOCR } from "./easyOcr";
import type { OcrResult } from "./types";

function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function recognize(
  imageBase64: string,
): Promise<OcrResult> {
  const errors: string[] = [];

  // Tier 1: 百度 OCR
  try {
    console.log("[OCR] Tier 1 百度 OCR...");
    const result = await baiduOCR(imageBase64);
    if (result.text.trim()) {
      console.log("[OCR] 百度 OCR 成功 ✓");
    } else {
      console.log("[OCR] 百度 OCR 完成，未识别到文字");
    }
    return result;
  } catch (err) {
    const message = getErrorMessage(err);
    errors.push(`百度 OCR: ${message}`);
    console.log(`[OCR] 百度 OCR 失败: ${message}`);
  }

  // Tier 2: PaddleOCR
  try {
    console.log("[OCR] Tier 2 PaddleOCR...");
    await startPaddleOCR();
    const result = await paddleOCR(imageBase64);
    if (result.text.trim()) {
      console.log("[OCR] PaddleOCR 成功 ✓");
    } else {
      console.log("[OCR] PaddleOCR 完成，未识别到文字");
    }
    return result;
  } catch (err) {
    const message = getErrorMessage(err);
    errors.push(`PaddleOCR: ${message}`);
    console.log(`[OCR] PaddleOCR 失败: ${message}`);
  }

  try {
    console.log("[OCR] Tier 3 EasyOCR (兜底)...");
    await startOCR();
    const result = await easyOCR(imageBase64);
    if (result.text.trim()) {
      console.log("[OCR] EasyOCR 成功 ✓");
    } else {
      console.log("[OCR] EasyOCR 完成，未识别到文字");
    }
    return result;
  } catch (err) {
    const message = getErrorMessage(err);
    errors.push(`EasyOCR: ${message}`);
    console.log(`[OCR] EasyOCR 失败: ${message}`);
    throw new Error(`OCR 识别失败，所有 OCR 引擎都不可用：${errors.join("；")}`);
  }
}
