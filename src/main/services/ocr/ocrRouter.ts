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

export async function recognize(
  imageBase64: string,
): Promise<{ text: string }> {
  // Tier 1: 百度 OCR
  try {
    console.log("[OCR] Tier 1 百度 OCR...");
    const result = await baiduOCR(imageBase64);
    if (result.text.trim()) {
      console.log("[OCR] 百度 OCR 成功 ✓");
      return result;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } catch (err: any) {
    console.log(`[OCR] 百度 OCR 失败: ${err.message}`);
  }

  // Tier 2: PaddleOCR
  try {
    console.log("[OCR] Tier 2 PaddleOCR...");
    await startPaddleOCR();
    const result = await paddleOCR(imageBase64);
    if (result.text.trim()) {
      console.log("[OCR] PaddleOCR 成功 ✓");
      return result;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } catch (err: any) {
    console.log(`[OCR] PaddleOCR 失败: ${err.message}`);
  }

  try {
    console.log("[OCR] Tier 3 EasyOCR (兜底)...");
    await startOCR();
    const result = await easyOCR(imageBase64);
    if (result.text.trim()) {
      console.log("[OCR] EasyOCR 成功 ✓");
      return result;
    }
    return result;
  } catch (err: any) {
    console.log(`[OCR] EasyOCR 失败: ${err.message}`);
    throw err;
  }
}
