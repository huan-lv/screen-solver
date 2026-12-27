/**
 * EasyOCR 本地识别服务 (Tier 3 — 最终兜底)
 *
 * 注意：文件名叫 paddleOcr 是历史原因，实际引擎是 EasyOCR
 * 通过 Python 子进程运行 ocr_server.py，通信端口 5001
 *
 * 引擎优先级：百度 API (Tier 1) > PaddleOCR (Tier 2) > EasyOCR (Tier 3)
 */
import { spawn, ChildProcess } from "child_process";
import http from "http";
import { join } from "path";
import { app } from "electron";
import {
  createLocalAuthToken,
  findAvailableLoopbackPort,
  getPythonProcessEnv,
  resolvePythonRuntime,
  waitForLocalHealth,
} from "./pythonRuntime";
import { toOcrResult, type OcrResult } from "./types";
let ocrProcess: ChildProcess | null = null;
// 启动状态和当前本地 HTTP 服务信息。
let startPromise: Promise<void> | null = null;
let startGeneration = 0;
let ready = false;
let ocrPort = 0;
let ocrAuthToken = "";
// 冷启动需要 import torch（数秒到十几秒）并加载 ch_sim/en 模型，首次
// 还可能伴随模型下载，30 秒必然超时误杀进程，因此预留充足时间。
const START_TIMEOUT_MS = 180_000;
const MAX_RESPONSE_BYTES = 1_048_576;
/** 返回开发环境或安装包中的 EasyOCR Python 脚本路径。 */
function getPythonScriptPath(file: string): string {
  return app.isPackaged
    ? join(process.resourcesPath, "python", file)
    : join(__dirname, "../../python", file);
}
/**
 * 启动 EasyOCR Python 服务。
 *
 * 通过 startPromise 合并并发启动，通过 generation 让停止后的旧流程失效，
 * 并在 Python 打印 ready 后额外等待 /health，避免首个请求撞在端口绑定阶段。
 */
export function startOCR(): Promise<void> {
  if (ready && ocrProcess && !ocrProcess.killed) return Promise.resolve();
  if (startPromise) return startPromise;

  const serverPath = getPythonScriptPath("ocr_server.py");
  const generation = ++startGeneration;
  const promise = startOCRInternal(serverPath, generation);
  startPromise = promise;
  void promise.catch(() => {
    if (startPromise === promise) startPromise = null;
  });
  return promise;
}

async function startOCRInternal(
  serverPath: string,
  generation: number,
): Promise<void> {
  let pythonRuntime;
  try {
    pythonRuntime = await resolvePythonRuntime("EASY_OCR_PYTHON", {
      engineName: "EasyOCR",
      preferredVersion: "3.11",
      requiredModules: ["flask", "PIL", "easyocr", "numpy", "torch"],
      requirementsFile: "requirements-easyocr.txt",
    });
  } catch (err) {
      if (generation === startGeneration) startPromise = null;
    throw err;
  }

  if (generation !== startGeneration) {
    throw new Error("EasyOCR 启动已取消");
  }

  const port = await findAvailableLoopbackPort();
  if (generation !== startGeneration) {
    throw new Error("EasyOCR 启动已取消");
  }

  const authToken = createLocalAuthToken();

  return new Promise((resolve, reject) => {
    const process = spawn(
      pythonRuntime.command,
      [...pythonRuntime.argsPrefix, serverPath],
      {
        windowsHide: true,
        env: {
          ...getPythonProcessEnv(),
          SCREEN_SOLVER_EASY_OCR_PORT: String(port),
          SCREEN_SOLVER_OCR_TOKEN: authToken,
        },
      },
    );
    ocrProcess = process;
    ocrPort = port;
    ocrAuthToken = authToken;
    let settled = false;
    let healthCheckStarted = false;
    let stdoutBuffer = "";
    let lastStderrLogAt = 0;
    const clearOwnedProcessState = (): void => {
      if (generation !== startGeneration || ocrProcess !== process) return;
      ready = false;
      if (ocrPort === port) ocrPort = 0;
      if (ocrAuthToken === authToken) ocrAuthToken = "";
      ocrProcess = null;
      startPromise = null;
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      clearOwnedProcessState();
      process.kill();
      reject(new Error("EasyOCR 启动超时，请确认模型已下载并检查 Python 环境"));
    }, START_TIMEOUT_MS);

    process.stdout!.on("data", (data: Buffer) => {
      const chunkText = data.toString();
      stdoutBuffer = `${stdoutBuffer}${chunkText}`.slice(-4_096);
      const msg = stdoutBuffer;

      if (msg.includes("EasyOCR ready") && !settled && !healthCheckStarted) {
        healthCheckStarted = true;
        void waitForLocalHealth(port, 5_000, authToken).then(
          () => {
            if (settled) return;
            if (generation !== startGeneration || ocrProcess !== process) {
              settled = true;
              clearTimeout(timer);
              reject(new Error("EasyOCR 启动已取消"));
              return;
            }
            settled = true;
            clearTimeout(timer);
            ready = true;
            resolve();
          },
          (error: unknown) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            clearOwnedProcessState();
            process.kill();
            reject(
              new Error(
                `EasyOCR 服务未就绪: ${error instanceof Error ? error.message : String(error)}`,
              ),
            );
          },
        );
      }

      // OCR stdout 可能包含用户识别出的屏幕文字。打包环境不写入这些内容，
      // 开发环境保留日志，便于诊断模型启动问题。
      if (chunkText.trim() && !app.isPackaged) {
        console.log("[EasyOCR:stdout]", chunkText.trim());
      }
    });

    process.stderr!.on("data", (data) => {
      const text = data.toString().trim();
      if (!text) return;
      const now = Date.now();
      if (!app.isPackaged || now - lastStderrLogAt >= 1_000) {
        lastStderrLogAt = now;
        console.error("[EasyOCR:stderr]", text.slice(-2_000));
      }
    });

    process.on("error", (err) => {
      // 子进程可能在宣布 ready 后才触发 error，例如 stdio/IPC 句柄失败。
      // 不能让已 resolve 的 startPromise 和 ready=true 继续指向死亡进程。
      if (settled) {
        clearOwnedProcessState();
        return;
      }
      settled = true;
      clearTimeout(timer);
      clearOwnedProcessState();
      reject(
        new Error(
          `EasyOCR 启动失败: ${err.message}，Python: ${pythonRuntime.label}`,
        ),
      );
    });

    process.on("exit", (code) => {
      console.log("[EasyOCR] 进程退出, 退出码:", code);
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        if (generation === startGeneration) startPromise = null;
        reject(
          new Error(
            `EasyOCR 启动失败，进程提前退出，退出码: ${code}，Python: ${pythonRuntime.label}`,
          ),
        );
      }
      clearOwnedProcessState();
      // ready 标记之后 settled 已为 true，因此正常退出也必须清理状态；
      // 否则下一次 OCR 会永久复用已 resolve 但已失效的 Promise。
    });
  });
}

/** 停止 EasyOCR 子进程，并使尚未完成的启动流程失效。 */
export function stopOCR(): void {
  startGeneration += 1;
  ready = false;
  startPromise = null;
  const process = ocrProcess;
  ocrProcess = null;
  ocrPort = 0;
  ocrAuthToken = "";
  process?.kill();
}

/**
 * 调用 EasyOCR HTTP 接口识别文字。
 *
 * 采用三段写入 JSON envelope，避免为大 Base64 字符串再创建一份完整副本；
 * 响应体和请求超时都由固定上限保护。
 */
export function recognize(imageBase64: string): Promise<OcrResult> {
  return new Promise((resolve, reject) => {
    if (!ocrPort) {
      reject(new Error("EasyOCR 服务尚未启动"));
      return;
    }
    if (!imageBase64 || imageBase64.length > 50_000_000) {
      reject(new Error("EasyOCR 输入图片无效或过大"));
      return;
    }
    // payload 来自 Buffer.toString("base64")，不会包含需要 JSON 转义的字符。
    // 通过三段写入 envelope，避免 JSON.stringify 再复制一份可能 50 MB 的字符串。
    const bodyPrefix = '{"image":"';
    const bodySuffix = '"}';
    const contentLength =
      Buffer.byteLength(bodyPrefix) +
      Buffer.byteLength(imageBase64) +
      Buffer.byteLength(bodySuffix);
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: ocrPort,
        path: "/ocr",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": contentLength,
          "X-Screen-Solver-Token": ocrAuthToken,
        },
        timeout: 30000,
      },
      (res) => {
        let data = "";
        let responseBytes = 0;
        res.on("error", reject);
        res.on("data", (chunk: Buffer) => {
          responseBytes += chunk.byteLength;
          if (responseBytes > MAX_RESPONSE_BYTES) {
            res.destroy(new Error("EasyOCR 响应过大"));
            return;
          }
          data += chunk.toString();
        });
        res.on("end", () => {
          if (res.statusCode !== 200) {
            reject(new Error(`EasyOCR 请求失败 (${res.statusCode || "未知"})`));
            return;
          }
          try {
            resolve(toOcrResult(JSON.parse(data)));
          } catch {
            reject(new Error("EasyOCR 解析响应失败"));
          }
        });
      },
    );
    req.setTimeout(30000, () => {
      req.destroy(new Error("EasyOCR 请求超时"));
    });
    req.on("error", reject);
    req.write(bodyPrefix);
    req.write(imageBase64);
    req.end(bodySuffix);
  });
}
