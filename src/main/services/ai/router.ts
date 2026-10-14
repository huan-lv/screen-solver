import { app } from "electron";
import { getProvider } from "./registry";
import { buildPrompt } from "./prompt";

const AI_REQUEST_TIMEOUT_MS = 45_000;
const MAX_ERROR_BODY_LENGTH = 16_384;
const MAX_QUESTION_CHARS = 50_000;
const MAX_RESPONSE_CHARS = 200_000;
const MAX_STREAM_BYTES = 8 * 1024 * 1024;
const MAX_SSE_BUFFER_CHARS = 1_048_576;

/** 校验并规范化 AI 服务地址，阻止携带账号密码或查询参数的 endpoint。 */
function validateBaseURL(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("AI 服务地址无效，请检查模型配置");
  }

  if (
    !["https:", "http:"].includes(url.protocol) ||
    !url.hostname ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error("AI 服务地址必须是 http(s) URL，且不能包含账号密码");
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const loopback = ["127.0.0.1", "localhost", "::1"].includes(hostname);
  if (
    url.protocol === "http:" &&
    !loopback &&
    (app.isPackaged || process.env.ALLOW_INSECURE_AI_HTTP !== "1")
  ) {
    throw new Error(
      "已阻止向非本机 HTTP AI 服务发送 API Key；请改用 HTTPS（开发环境如确认网络可信，可设置 ALLOW_INSECURE_AI_HTTP=1）",
    );
  }

  return url.toString().replace(/\/+$/, "");
}

/**
 * 把 Node fetch 的通用 "fetch failed" 转成可排查的提示。
 *
 * undici 在连接拒绝、HTTPS/TLS 不匹配、证书不受信和网络中断时都可能只
 * 抛出同一条错误。这里保留底层 cause 的简短信息，同时根据 endpoint 协议
 * 提醒用户检查服务端究竟提供 HTTP 还是 HTTPS。
 */
function formatNetworkError(error: unknown, baseURL: string): string {
  const message = error instanceof Error ? error.message : String(error);
  if (message.toLowerCase() !== "fetch failed") {
    return `AI 网络请求失败: ${message.split(baseURL).join("[endpoint]")}`;
  }

  let causeText = "";
  if (error instanceof Error && error.cause) {
    const cause = error.cause as { code?: unknown; message?: unknown };
    const code = typeof cause.code === "string" ? cause.code : "";
    const detail = typeof cause.message === "string" ? cause.message : "";
    causeText = code || detail;
  }

  try {
    const endpoint = new URL(baseURL);
    const protocolHint =
      endpoint.protocol === "https:"
        ? `当前地址使用 HTTPS；请确认 ${endpoint.hostname}:${endpoint.port || "443"} 已配置 TLS。若服务只提供普通 HTTP，请把设置地址改为 http://${endpoint.host}${endpoint.pathname}；开发环境使用局域网 HTTP 还需要设置 ALLOW_INSECURE_AI_HTTP=1。`
        : "请确认 AI 服务已启动、端口可访问，并检查防火墙或代理设置。";
    return `AI 网络请求失败：无法连接 ${baseURL}。${protocolHint}${
      causeText ? `（底层原因：${causeText}）` : ""
    }`;
  } catch {
    return `AI 网络请求失败：无法连接 [endpoint]${
      causeText ? `（底层原因：${causeText}）` : ""
    }`;
  }
}

/** 在响应体大小上限内读取文本，防止异常服务返回无限大的错误内容。 */
async function readLimitedText(
  response: Response,
  limit: number,
): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytesRead = 0;
  try {
    while (bytesRead < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      const remaining = limit - bytesRead;
      const chunk = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      bytesRead += chunk.byteLength;
      text += decoder.decode(chunk, { stream: bytesRead < limit });
    }
    text += decoder.decode();
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return text.slice(0, limit);
}

/**
 * 调用大模型 API 并以异步生成器流式返回回答。
 *
 * 这里同时处理三类边界：调用方 AbortSignal、总请求超时、SSE 响应大小。
 * 生成器结束或被取消时主动 cancel response body，避免只释放 reader 锁而
 * 让底层 HTTP 连接继续占用资源。
 */
export async function* solve(
  text: string,
  providerId = "deepseek",
  signal: AbortSignal,
): AsyncGenerator<string> {
  const question = text.trim();
  if (!question) throw new Error("题目内容不能为空");
  if (question.length > MAX_QUESTION_CHARS) {
    throw new Error("题目内容过长，请缩小截图或删减后重试");
  }

  const provider = getProvider(providerId);
  if (!provider.apiKey.trim()) {
    throw new Error(`尚未配置 ${provider.name} API Key，请先到设置页填写`);
  }

  const baseURL = validateBaseURL(provider.baseURL);
  const { system, user } = buildPrompt(question);
  const reasoningModel = /^gpt-5(?:[.-]|$)/i.test(provider.model);
  const requestController = new AbortController();
  let timedOut = false;
  const abortFromCaller = (): void => requestController.abort(signal.reason);
  if (signal.aborted) requestController.abort(signal.reason);
  else signal.addEventListener("abort", abortFromCaller, { once: true });
  const timeout = setTimeout(() => {
    timedOut = true;
    requestController.abort();
  }, AI_REQUEST_TIMEOUT_MS);

  try {
    let response: Response;
    try {
      response = await fetch(`${baseURL}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${provider.apiKey}`,
        },
        body: JSON.stringify({
          model: provider.model,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          stream: true,
          // 较新的 reasoning 兼容接口会拒绝 temperature 和 max_tokens。
          // 其他供应商保留旧参数格式，GPT-5 则使用兼容的 completion budget 字段。
          ...(reasoningModel
            ? { max_completion_tokens: 800 }
            : { temperature: 0.3, max_tokens: 800 }),
        }),
        signal: requestController.signal,
        redirect: "error",
      });
    } catch (error) {
      if (timedOut) throw new Error("AI 请求超时，请检查网络或服务地址");
      if (error instanceof Error && error.name === "AbortError") throw error;
      throw new Error(formatNetworkError(error, baseURL));
    }

    if (!response.ok) {
      let errorBody = "";
      try {
        errorBody = await readLimitedText(response, MAX_ERROR_BODY_LENGTH);
      } catch (error) {
        // 总请求超时也覆盖“已返回响应头但迟迟不结束错误 body”的情况。
        // 保留可操作的超时提示，不把底层 undici AbortError 直接暴露给悬浮窗。
        if (timedOut) {
          throw new Error("AI 请求超时，请检查网络或服务地址");
        }
        throw error;
      }
      const safeErrorBody = provider.apiKey
        ? errorBody.split(provider.apiKey).join("[REDACTED]")
        : errorBody;
      throw new Error(
        `API 请求失败 (${response.status})${safeErrorBody ? `: ${safeErrorBody}` : ""}`,
      );
    }
    if (!response.body) throw new Error("API 响应没有可读取的流");

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let streamBytes = 0;
    let responseChars = 0;
    const parseSseLine = (
      line: string,
    ): { done: boolean; content?: string } => {
      if (!line.startsWith("data:")) return { done: false };
      const data = line.slice(5).trim();
      if (data === "[DONE]") return { done: true };
      if (!data) return { done: false };
      try {
        const json = JSON.parse(data) as {
          choices?: Array<{ delta?: { content?: unknown } }>;
        };
        const content = json.choices?.[0]?.delta?.content;
        return {
          done: false,
          ...(typeof content === "string" && content ? { content } : {}),
        };
      } catch {
        // 单行 JSON 可能被供应商扩展为非标准事件，跳过并继续流式输出。
        return { done: false };
      }
    };
    try {
      while (true) {
        if (requestController.signal.aborted) {
          if (timedOut) throw new Error("AI 请求超时，请检查网络或服务地址");
          return;
        }

        const { done, value } = await reader.read();
        if (done) break;
        streamBytes += value.byteLength;
        if (streamBytes > MAX_STREAM_BYTES) {
          throw new Error("AI 响应过大，已停止读取");
        }
        const decodedChunk = decoder.decode(value, { stream: true });
        if (buffer.length + decodedChunk.length > MAX_SSE_BUFFER_CHARS) {
          throw new Error("AI 响应格式异常，单条消息过大");
        }
        buffer += decodedChunk;
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          const parsed = parseSseLine(line);
          if (parsed.done) return;
          if (parsed.content && responseChars < MAX_RESPONSE_CHARS) {
            const content = parsed.content.slice(
              0,
              MAX_RESPONSE_CHARS - responseChars,
            );
            responseChars += content.length;
            if (content) yield content;
            if (responseChars >= MAX_RESPONSE_CHARS) return;
          }
        }
      }

      buffer += decoder.decode();

      // 某些 OpenAI 兼容服务在最后一条 data 记录后立即关闭连接，不追加换行。
      // 这里补解析残留 buffer，避免丢掉最后一个 token。
      if (buffer) {
        const parsed = parseSseLine(buffer);
        if (parsed.content && responseChars < MAX_RESPONSE_CHARS) {
          const content = parsed.content.slice(
            0,
            MAX_RESPONSE_CHARS - responseChars,
          );
          responseChars += content.length;
          if (content) yield content;
        }
      }
    } catch (error) {
      if (timedOut) throw new Error("AI 请求超时，请检查网络或服务地址");
      throw error;
    } finally {
      // 达到响应/字符预算后必须主动 cancel body；只释放 reader 锁可能仍让
      // HTTP 流保持打开状态。
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", abortFromCaller);
  }
}
