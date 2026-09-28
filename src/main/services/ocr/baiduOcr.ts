/**
 * 百度 OCR API — 高精度文字识别（中英混合、公式、术语均准确）
 *
 * 接入文档：https://ai.baidu.com/ai-doc/OCR/1k3h7y3db
 * 免费额度：每日 500 次，个人使用绰绰有余
 *
 * 认证流程：
 *   1. 用 API Key + Secret Key 换取 access_token（有效期 30 天）
 *   2. 用 access_token 调用 OCR 接口
 *
 * OCR 接口选用 accurate_basic（高精度版）：
 *   - 中英混合自动识别
 *   - 自动检测文字方向并旋转
 *   - 段落识别（保留换行结构）
 *   - 返回每行置信度
 */
import type { OcrBlock, OcrResult } from "./types";

let cachedToken: string = "";
let tokenExpireAt: number = 0;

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

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function getWordBounds(word: BaiduWord): Omit<OcrBlock, "text" | "confidence"> {
  const left = asNumber(word.location?.left);
  const top = asNumber(word.location?.top);
  const width = asNumber(word.location?.width);
  const height = asNumber(word.location?.height);

  if (left !== undefined && top !== undefined && width !== undefined && height !== undefined) {
    return { left, top, width, height };
  }

  const vertices = word.vertexes_location || [];
  const xs = vertices.map((vertex) => asNumber(vertex.x)).filter((x): x is number => x !== undefined);
  const ys = vertices.map((vertex) => asNumber(vertex.y)).filter((y): y is number => y !== undefined);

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

function getEnv(key: string): string {
  const e = process["env"] as Record<string, string | undefined>;
  return e[key] || "";
}

async function getAccessToken(): Promise<string> {
  // 缓存未过期直接复用
  if (cachedToken !== "" && Date.now() < tokenExpireAt) {
    return cachedToken;
  }

  const apiKey = getEnv("BAIDU_OCR_API_KEY");
  const secretKey = getEnv("BAIDU_OCR_SECRET_KEY");

  if (!apiKey || !secretKey) {
    throw new Error("百度 OCR API Key 或 Secret Key 未配置，请在 .env 中设置");
  }

  const url =
    `https://aip.baidubce.com/oauth/2.0/token` +
    `?grant_type=client_credentials` +
    `&client_id=${apiKey}` +
    `&client_secret=${secretKey}`;

  const res = await fetch(url, { method: "POST" });
  const json = await res.json();

  if (json.error) {
    throw new Error(
      `百度 OCR 认证失败: ${json.error_description || json.error}`,
    );
  }

  cachedToken = json.access_token;
  // 提前 1 小时过期，避免临界情况
  tokenExpireAt = Date.now() + (json.expires_in - 3600) * 1000;

  console.log("[百度OCR] access_token 获取成功");
  return cachedToken;
}

export async function baiduOCR(imageBase64: string): Promise<OcrResult> {
  const token = await getAccessToken();

  const params = new URLSearchParams();
  params.append("image", imageBase64);
  params.append("language_type", "CHN_ENG"); // 中英混合
  params.append("detect_direction", "true"); // 自动旋转纠正
  params.append("paragraph", "true"); // 段落识别，保留换行
  params.append("probability", "true"); // 返回每行置信度

  const res = await fetch(
    `https://aip.baidubce.com/rest/2.0/ocr/v1/accurate_basic?access_token=${token}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params,
    },
  );

  const json = await res.json();

  if (json.error_code) {
    throw new Error(
      `百度 OCR 识别失败: ${json.error_msg} (code: ${json.error_code})`,
    );
  }

  const wordsResult = json.words_result as BaiduWord[] | undefined;
  const blocks = (Array.isArray(wordsResult) ? wordsResult : [])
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
  const text = blocks.map((block) => block.text).join("\n");

  console.log(`[百度OCR] 识别到 ${wordsResult?.length || 0} 行文字`);
  return { text, blocks };
}
