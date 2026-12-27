/**
 * OCR 三层降级路由器
 *
 * Tier 1 — 百度 OCR API（云端，~98% 准确率，需联网）
 * Tier 2 — PaddleOCR（本地，~95% 准确率，需 Python 3.11）
 * Tier 3 — EasyOCR（本地兜底，~85% 准确率，兼容性最好）
 */

import { baiduOCR } from "./baiduOcr";
import { getBaiduCredentials } from "../ai/registry";
import {
  paddleOCR,
  startPaddleOCR,
  stopPaddleOCR,
} from "./paddleOcr";
import { recognize as easyOCR, startOCR, stopOCR } from "./easyOcr";
import { limitOcrResult, type OcrResult } from "./types";

function getErrorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message.length > 2_000 ? `${message.slice(0, 2_000)}…` : message;
}

/** 判断错误是否说明本地 OCR 子进程已不可靠，需要下次请求前重启。 */
function shouldRestartLocalEngine(message: string): boolean {
  // 400/413 是调用方输入错误，重启重量级模型只会增加延迟；连接、超时、
  // 协议等错误则可能留下失效 Python 进程，需要在下次重试前干净重启。
  return !/请求失败 \((?:400|413)\b/.test(message);
}

// 熔断窗口只需要覆盖“连续截图”这个短时段，避免一秒内重复点击反复
// 冷启动模型；超过 30 秒后用户大概率已经准备好重新发起一次完整尝试。
// 原先的 2 分钟熔断会让一次正常的冷启动超时把本地引擎长时间彻底禁用，
// 表现为“百度失败后本地 OCR 一直不运行”。
const LOCAL_RETRY_DELAY_MS = 30 * 1000;
let paddleUnavailableUntil = 0;
let easyUnavailableUntil = 0;

/**
 * 按“百度云端 -> PaddleOCR 本地 -> EasyOCR 本地兜底”的顺序识别。
 *
 * 每层都要求返回非空文本才算成功；本地引擎启动失败会短暂熔断，避免
 * 用户连续截图时反复加载 Python 和模型。错误只保留短摘要，最终一次性汇总。
 */
export async function recognize(
  imageBase64: string,
): Promise<OcrResult> {
  const errors: string[] = [];

  // Tier 1: 百度 OCR。没有完整凭据时直接跳过网络请求，避免新安装包
  // 每次截图都先发起一次必然失败的认证请求。
  let baiduConfigured = false;
  try {
    const credentials = getBaiduCredentials();
    baiduConfigured = Boolean(
      credentials.apiKey.trim() && credentials.secretKey.trim(),
    );
  } catch (err) {
    // 配置读取失败不应阻断本地 OCR；把它视为云端未配置并继续降级。
    console.warn(
      "[OCR] 百度 OCR 配置读取失败，将跳过百度 OCR:",
      getErrorMessage(err),
    );
  }

  if (baiduConfigured) {
    try {
      console.log("[OCR] Tier 1 百度 OCR...");
      const result = limitOcrResult(await baiduOCR(imageBase64));
      if (result.text.trim()) {
        console.log("[OCR] 百度 OCR 成功 ✓");
        return result;
      }
      errors.push("百度 OCR: 未识别到文字");
      console.log("[OCR] 百度 OCR 完成，未识别到文字，继续本地引擎");
    } catch (err) {
      const message = getErrorMessage(err);
      errors.push(`百度 OCR: ${message}`);
      console.log(`[OCR] 百度 OCR 失败: ${message}`);
    }
  } else {
    errors.push("百度 OCR: 未配置完整凭据，已跳过");
    console.log("[OCR] 未配置百度 OCR 凭据，跳过 Tier 1");
  }

  // Tier 2: PaddleOCR。启动失败后短时间内不重复拉起重型 Python/模型。
  if (Date.now() >= paddleUnavailableUntil) {
    try {
      console.log("[OCR] Tier 2 PaddleOCR...");
      await startPaddleOCR();
      const result = limitOcrResult(await paddleOCR(imageBase64));
      if (result.text.trim()) {
        console.log("[OCR] PaddleOCR 成功 ✓");
        return result;
      }
      errors.push("PaddleOCR: 未识别到文字");
      console.log("[OCR] PaddleOCR 完成，未识别到文字，继续 EasyOCR");
    } catch (err) {
      const message = getErrorMessage(err);
      if (shouldRestartLocalEngine(message)) {
        paddleUnavailableUntil = Date.now() + LOCAL_RETRY_DELAY_MS;
        stopPaddleOCR();
      } else {
        // 400/413 只是调用方输入错误，不代表模型进程不健康。保留进程，
        // 让下一次合法选区继续复用它。
        paddleUnavailableUntil = 0;
      }
      errors.push(`PaddleOCR: ${message}`);
      console.log(`[OCR] PaddleOCR 失败: ${message}`);
    }
  } else {
    errors.push("PaddleOCR: 最近启动失败，暂时跳过");
  }

  if (Date.now() >= easyUnavailableUntil) {
    try {
      console.log("[OCR] Tier 3 EasyOCR (兜底)...");
      await startOCR();
      const result = limitOcrResult(await easyOCR(imageBase64));
      if (result.text.trim()) {
        console.log("[OCR] EasyOCR 成功 ✓");
        return result;
      }
      errors.push("EasyOCR: 未识别到文字");
      console.log("[OCR] EasyOCR 完成，未识别到文字");
    } catch (err) {
      const message = getErrorMessage(err);
      if (shouldRestartLocalEngine(message)) {
        easyUnavailableUntil = Date.now() + LOCAL_RETRY_DELAY_MS;
        stopOCR();
      } else {
        // 本地引擎已经正确拒绝异常/超大请求时，不要把一个健康引擎熔断掉。
        easyUnavailableUntil = 0;
      }
      errors.push(`EasyOCR: ${message}`);
      console.log(`[OCR] EasyOCR 失败: ${message}`);
    }
  } else {
    errors.push("EasyOCR: 最近启动失败，暂时跳过");
  }

  const detail = errors.join("；");
  throw new Error(
    `OCR 识别失败，所有 OCR 引擎都不可用：${detail.slice(0, 6_000)}`,
  );
}
