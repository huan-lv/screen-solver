/**
 * 百度 OCR API — 高精度文字识别（中英混合、公式、术语均准确）。
 * 网络请求带超时和响应大小上限，避免无网络时一直阻塞截图流程。
 */
import type { OcrBlock, OcrResult } from "./types";
import { getBaiduCredentials } from "../ai/registry";
import { createHash } from "node:crypto";

let cachedToken = "";
let tokenExpireAt = 0;
let cachedCredentialFingerprint = "";
let tokenRequest: Promise<string> | null = null;
let tokenRequestFingerprint = "";
// 云端 OCR 正常 1~3 秒返回。超时只覆盖“网络不通/代理挂起”这种需要
// 快速降级到本地引擎的场景，10 秒足够容纳一次正常的跨网请求，同时避免
// 断网时每次截图都先干等 20 秒才进入本地 OCR 链路。
const BAIDU_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 1_048_576;
// 百度表单编码 OCR 接口允许的图片比本地服务小。保持较小上限既符合接口
// 约束，也避免 URLSearchParams 在发送前再复制一份完整 URL 编码字符串。
const MAX_IMAGE_BASE64_LENGTH = 5_500_000;

type BaiduLocation = {
  left?: unknown;
  top?: unknown;
  width?: unknown;
  height?: unknown;
};

type BaiduVertex = {
  x?: unknown;
  y?: unknown;
};

type BaiduWord = {
  words?: unknown;
  probability?: { average?: unknown };
  location?: BaiduLocation;
  vertexes_location?: BaiduVertex[];
};

/** 将未知值转换为有限数字，异常字段直接交给上层按缺省值处理。 */
function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

/**
 * 读取百度文字块的位置。
 *
 * 新接口通常返回矩形 location；部分响应只提供四边形顶点。优先使用
 * 矩形，缺失时再用顶点求包围盒，统一成 OcrBlock 的几何字段。
 */
function getWordBounds(word: BaiduWord): Omit<OcrBlock, "text" | "confidence"> {
  const left = asNumber(word.location?.left);
  const top = asNumber(word.location?.top);
  const width = asNumber(word.location?.width);
  const height = asNumber(word.location?.height);

  if (
    left !== undefined &&
    top !== undefined &&
    width !== undefined &&
    height !== undefined
  ) {
    return { left, top, width, height };
  }

  const vertices = word.vertexes_location || [];
  const xs = vertices
    .map((vertex) => asNumber(vertex.x))
    .filter((x): x is number => x !== undefined);
  const ys = vertices
    .map((vertex) => asNumber(vertex.y))
    .filter((y): y is number => y !== undefined);

  if (xs.length === 0 || ys.length === 0) return {};

  const vertexLeft = Math.min(...xs);
  const vertexTop = Math.min(...ys);
  return {
    left: vertexLeft,
    top: vertexTop,
    width: Math.max(...xs) - vertexLeft,
    height: Math.max(...ys) - vertexTop,
  };
}

/** 在响应体读取上限内流式读取文本，避免异常服务返回无限大 body。 */
async function readResponseText(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytesRead = 0;
  try {
    while (bytesRead < MAX_RESPONSE_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      const remaining = MAX_RESPONSE_BYTES - bytesRead;
      const chunk = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      bytesRead += chunk.byteLength;
      text += decoder.decode(chunk, { stream: bytesRead < MAX_RESPONSE_BYTES });
    }
    text += decoder.decode();
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return text.slice(0, MAX_RESPONSE_BYTES);
}

/** 发起百度 JSON 请求，统一处理超时、响应大小、HTTP 错误和敏感 URL。 */
async function requestJson(
  url: string,
  init: RequestInit,
  operation: string,
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BAIDU_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      redirect: "error",
    });
    const body = await readResponseText(response);
    let json: unknown;
    try {
      json = body ? JSON.parse(body) : {};
    } catch {
      throw new Error(`${operation}返回了无效响应`);
    }

    if (!response.ok) {
      const message =
        typeof json === "object" && json !== null && "error_msg" in json
          ? String((json as { error_msg?: unknown }).error_msg || "")
          : "服务器错误";
      const safeMessage = message.length > 2_000
        ? `${message.slice(0, 2_000)}…`
        : message;
      throw new Error(`${operation}失败 (${response.status}): ${safeMessage}`);
    }
    if (typeof json !== "object" || json === null) {
      throw new Error(`${operation}返回格式无效`);
    }
    return json as Record<string, unknown>;
  } catch (error) {
    // undici 在不同 Electron/Node 版本可能抛 DOMException 或普通 Error；
    // 使用稳定的 name 字段兼容这两种情况。
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(`${operation}请求超时`);
    }
    // 识别接口把短期 access token 放在查询串中。不要原样抛出可能包含完整
    // URL 的错误，避免 token 出现在日志或 renderer 错误提示里。
    if (url.includes("access_token=")) {
      throw new Error(`${operation}网络请求失败`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 获取百度 access_token，并按“凭据指纹 + 过期时间”复用缓存。
 *
 * 同一凭据的并发请求共享一个 token Promise；设置页更换凭据后，旧凭据的
 * token 不会继续复用。
 */
async function getAccessToken(): Promise<string> {
  const { apiKey, secretKey } = getBaiduCredentials();
  if (!apiKey || !secretKey) {
    throw new Error(
      "百度 OCR API Key 或 Secret Key 未配置，请在设置/环境变量中配置",
    );
  }

  // 设置页可能在运行中替换凭据。旧凭据的 token 绝不能用于新凭据。
  const credentialFingerprint = createHash("sha256")
    .update(apiKey)
    .update("\0")
    .update(secretKey)
    .digest("hex");
  if (
    cachedToken &&
    credentialFingerprint === cachedCredentialFingerprint &&
    Date.now() < tokenExpireAt
  ) {
    return cachedToken;
  }

  if (tokenRequest && tokenRequestFingerprint === credentialFingerprint) {
    return tokenRequest;
  }
  tokenRequest = requestAccessToken(apiKey, secretKey, credentialFingerprint);
  tokenRequestFingerprint = credentialFingerprint;
  try {
    return await tokenRequest;
  } finally {
    if (tokenRequestFingerprint === credentialFingerprint) {
      tokenRequest = null;
      tokenRequestFingerprint = "";
    }
  }
}

/** 使用百度 OAuth 接口换取 access_token，并缓存到安全的进程内存中。 */
async function requestAccessToken(
  apiKey: string,
  secretKey: string,
  credentialFingerprint: string,
): Promise<string> {

  // 使用 POST body 传递 client_secret，避免把密钥写入代理/服务器 URL 日志。
  const params = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: apiKey,
    client_secret: secretKey,
  });
  const json = await requestJson(
    "https://aip.baidubce.com/oauth/2.0/token",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params,
    },
    "百度 OCR 认证",
  );

  if (json.error) {
    throw new Error(
      `百度 OCR 认证失败: ${String(json.error_description || json.error)}`,
    );
  }
  if (typeof json.access_token !== "string" || !json.access_token) {
    throw new Error("百度 OCR 认证未返回 access_token");
  }

  cachedToken = json.access_token;
  cachedCredentialFingerprint = credentialFingerprint;
  const parsedExpiresIn = Number(json.expires_in);
  const expiresIn = Number.isFinite(parsedExpiresIn) && parsedExpiresIn > 0
    ? parsedExpiresIn
    : 3600;
  // 为时钟偏差和网络延迟预留短安全边界。不能把整整一小时都扣掉，
  // 否则有效 token 只缓存约一分钟，会导致正常 OCR 会话反复认证。
  tokenExpireAt = Date.now() + Math.max(1, expiresIn - 60) * 1000;
  return cachedToken;
}

/**
 * 调用百度高精度 OCR，并把供应商响应转换成统一 OcrResult。
 *
 * 图片过大、凭据缺失或网络失败都会抛出可读错误，由 ocrRouter 继续降级
 * 到本地引擎。
 */
export async function baiduOCR(imageBase64: string): Promise<OcrResult> {
  if (typeof imageBase64 !== "string" || imageBase64.length === 0) {
    throw new Error("截图数据无效");
  }
  if (imageBase64.length > MAX_IMAGE_BASE64_LENGTH) {
    throw new Error("截图数据超过百度 OCR 请求上限，将改用本地 OCR");
  }

  const token = await getAccessToken();
  const params = new URLSearchParams({
    image: imageBase64,
    language_type: "CHN_ENG",
    detect_direction: "true",
    paragraph: "true",
    probability: "true",
  });
  const json = await requestJson(
    `https://aip.baidubce.com/rest/2.0/ocr/v1/accurate_basic?access_token=${encodeURIComponent(token)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params,
    },
    "百度 OCR 识别",
  );

  if (json.error_code) {
    throw new Error(
      `百度 OCR 识别失败: ${String(json.error_msg || "未知错误")} (code: ${String(json.error_code)})`,
    );
  }

  const wordsResult = Array.isArray(json.words_result)
    ? (json.words_result as BaiduWord[])
    : [];
  const blocks = wordsResult
    .map((word): OcrBlock | null => {
      if (typeof word.words !== "string" || !word.words.trim()) return null;
      const confidence = asNumber(word.probability?.average);
      return {
        text: word.words,
        ...(confidence === undefined ? {} : { confidence }),
        ...getWordBounds(word),
      };
    })
    .filter((block): block is OcrBlock => block !== null);

  return { text: blocks.map((block) => block.text).join("\n"), blocks };
}
