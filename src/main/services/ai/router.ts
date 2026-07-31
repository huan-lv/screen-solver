import { getProvider } from "./registry";
import { buildPrompt } from "./prompt";

/**
 * 调用大模型 API，流式返回回答
 *
 * 使用原生 fetch 而非 OpenAI SDK：
 * - Electron 内置 Node.js 原生支持 fetch
 * - OpenAI SDK 在 electron-vite 打包后存在内部模块解析问题
 * - DeepSeek / 通义千问 均兼容 OpenAI 的 /v1/chat/completions 格式
 *
 * @param text OCR 识别出的题目文字
 * @param providerId 模型标识，默认 "deepseek"
 * @param signal? 停止信号
 * @returns AsyncGenerator，逐 token yield
 */
export async function* solve(
  text: string,
  providerId: string = "deepseek",
  signal: AbortSignal
): AsyncGenerator<string> {
  const provider = getProvider(providerId);
  const { system, user } = buildPrompt(text);

  // 发起流式请求
  const response = await fetch(`${provider.baseURL}/chat/completions`, {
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
      stream: true, // 启用 SSE 流式响应
      temperature: 0.3, // 低温度 = 少发散 = 搜题答案更确定
      max_tokens: 800, // 限制输出长度，防止长篇大论
    }),
    signal
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`API 请求失败 (${response.status}): ${errText}`);
  }
  if (!response.body) {
    throw new Error("API 响应没有可读取的流");
  }
  // 解析 SSE 流
  // 格式：data: {"choices":[{"delta":{"content":"..."}}]}\n\n
  //        ...
  //        data: [DONE]
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = ""; // 缓冲区：处理跨 chunk 的 JSON 不完整情况

  while (true) {
    if (signal?.aborted) return;
    const { done, value } = await reader.read();
    if (done) break;

    // 解码二进制数据 → 按 \n 分割 → 最后一段（可能不完整）留在 buffer
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";

    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      const data = line.slice(6); // 去掉 "data: " 前缀
      if (data === "[DONE]") return; // 流结束标记

      try {
        const json = JSON.parse(data);
        const content = json.choices?.[0]?.delta?.content;
        if (content) yield content; // 逐 token 返回给调用方
      } catch {
        // 跳过解析失败的行（极少发生，但容错处理）
      }
    }
  }
}
