/**
 * PaddleOCR 本地高精度服务 (Tier 2)
 *
 * 使用独立的 Python 3.11 环境 (conda paddle_env)，避免和 EasyOCR (base 环境) 冲突
 * 端口 5002，中文准确率 ~95%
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
let ocrPort = 0;
let ocrAuthToken = "";
const MAX_RESPONSE_BYTES = 1_048_576;

/** 返回开发环境或安装包中的 PaddleOCR Python 脚本路径。 */
function getPythonScriptPath(file: string): string {
  return app.isPackaged
    ? join(process.resourcesPath, "python", file)
    : join(__dirname, "../../python", file);
}
// startPromise 负责合并并发启动；generation 用来让 stop 后的旧启动流程失效。
let startPromise: Promise<void> | null = null;
let startGeneration = 0;
let ready = false;
// 冷启动包含 Python 解释器启动、import paddle/paddleocr 以及模型首次
// 加载（甚至下载）。普通硬盘 + CPU 推理环境下常需 1~3 分钟，30 秒会把
// 正常加载误判成启动失败并杀掉进程，因此预留充足超时。
const START_TIMEOUT_MS = 180_000;

/**
 * 启动 PaddleOCR 子进程。
 *
 * 已就绪时直接复用；正在启动时共享同一个 Promise，避免多个截图请求各自
 * 拉起 Python 和模型。真正的进程创建与健康检查在 startPaddleOCRInternal 中。
 */
export function startPaddleOCR(): Promise<void> {
  if (ready && ocrProcess && !ocrProcess.killed) return Promise.resolve();
  if (startPromise) return startPromise;

  const serverPath = getPythonScriptPath("ppocr_server.py");
  const generation = ++startGeneration;
  const promise = startPaddleOCRInternal(serverPath, generation);
  startPromise = promise;
  void promise.catch(() => {
    if (startPromise === promise) startPromise = null;
  });
  return promise;
}

/**
 * 解析 Python 运行时、申请端口、启动服务并等待 /health。
 *
 * generation 用于处理“启动过程中用户退出/切换流程”的竞态：旧流程即使
 * 后续打印 ready，也不能把已经停止的进程重新标记为当前可用。
 */
async function startPaddleOCRInternal(
  serverPath: string,
  generation: number,
): Promise<void> {
  let pythonRuntime;
  try {
    pythonRuntime = await resolvePythonRuntime("PADDLE_OCR_PYTHON", {
      engineName: "PaddleOCR",
      preferredVersion: "3.11",
      requiredModules: ["flask", "paddle", "paddleocr", "cv2", "numpy"],
      requirementsFile: "requirements-paddleocr.txt",
    });
  } catch (err) {
    if (generation === startGeneration) startPromise = null;
    throw err;
  }

  if (generation !== startGeneration) {
    throw new Error("PaddleOCR 启动已取消");
  }

  const port = await findAvailableLoopbackPort();
  if (generation !== startGeneration) {
    throw new Error("PaddleOCR 启动已取消");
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
          SCREEN_SOLVER_PADDLE_OCR_PORT: String(port),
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
      reject(new Error("PaddleOCR 启动超时，请确认模型已下载并检查 Python 环境"));
    }, START_TIMEOUT_MS);

    process.stdout!.on("data", (data: Buffer) => {
      const chunkText = data.toString();
      stdoutBuffer = `${stdoutBuffer}${chunkText}`.slice(-4_096);
      const msg = stdoutBuffer;
      if (
        msg.includes("PaddleOCR ready") &&
        !settled &&
        !healthCheckStarted
      ) {
        healthCheckStarted = true;
        void waitForLocalHealth(port, 5_000, authToken).then(
          () => {
            if (settled) return;
            if (generation !== startGeneration || ocrProcess !== process) {
              settled = true;
              clearTimeout(timer);
              reject(new Error("PaddleOCR 启动已取消"));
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
                `PaddleOCR 服务未就绪: ${error instanceof Error ? error.message : String(error)}`,
              ),
            );
          },
        );
      }
      // OCR stdout 可能包含用户识别出的屏幕文字。打包环境不写入这些内容，
      // 开发环境保留日志，便于诊断模型启动问题。
      if (chunkText.trim() && !app.isPackaged) {
        console.log("[PaddleOCR:stdout]", chunkText.trim());
      }
    });

    process.stderr!.on("data", (data) => {
      const text = data.toString().trim();
      if (!text) return;
      const now = Date.now();
      if (!app.isPackaged || now - lastStderrLogAt >= 1_000) {
        lastStderrLogAt = now;
        console.error("[PaddleOCR:stderr]", text.slice(-2_000));
      }
    });

    process.on("error", (err) => {
      // 子进程可能在宣布 ready 后仍然触发 error。清理缓存状态，确保下一次
      // OCR 请求可以重新启动，而不是复用已死亡的进程。
      if (settled) {
        clearOwnedProcessState();
        return;
      }
      settled = true;
      clearTimeout(timer);
      clearOwnedProcessState();
      reject(
        new Error(
          `PaddleOCR 启动失败: ${err.message}，Python: ${pythonRuntime.label}`,
        ),
      );
    });

    process.on("exit", (code) => {
      console.log("[PaddleOCR] 进程退出, 退出码:", code);
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        if (generation === startGeneration) startPromise = null;
        reject(
          new Error(
            `PaddleOCR 启动失败，进程提前退出，退出码: ${code}，Python: ${pythonRuntime.label}`,
          ),
        );
      }
      // 已 ready 的进程正常退出时同样要清理 startPromise；否则后续请求会
      // 永久复用已经完成但实际失效的 Promise，无法重启。
      clearOwnedProcessState();
    });
  });
}
/** 停止 PaddleOCR 子进程，并使当前尚未完成的启动流程失效。 */
export function stopPaddleOCR(): void {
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
 * 通过本地 HTTP 服务识别图片。
 *
 * 请求体采用三段写入，避免 JSON.stringify 再复制一份可能几十 MB 的
 * Base64 字符串；响应体同时受字节数上限保护。
 */
export function paddleOCR(imageBase64: string): Promise<OcrResult> {
  return new Promise((resolve, reject) => {
    if (!ocrPort) {
      reject(new Error("PaddleOCR 服务尚未启动"));
      return;
    }
    if (!imageBase64 || imageBase64.length > 50_000_000) {
      reject(new Error("PaddleOCR 输入图片无效或过大"));
      return;
    }
    // payload 来自 Buffer.toString("base64")，不会包含需要 JSON 转义的字符。
    // 因此只写入首尾 envelope 和现有字符串，不再分配一份完整 JSON body。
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
            res.destroy(new Error("PaddleOCR 响应过大"));
            return;
          }
          data += chunk.toString();
        });
        res.on("end", () => {
          if (res.statusCode !== 200) {
            reject(new Error(`PaddleOCR 请求失败 (${res.statusCode || "未知"})`));
            return;
          }
          try {
            resolve(toOcrResult(JSON.parse(data)));
          } catch {
            reject(new Error("PaddleOCR 解析响应失败"));
          }
        });
      },
    );
    req.setTimeout(30000, () => {
      req.destroy(new Error("PaddleOCR 请求超时"));
    });
    req.on("error", reject);
    req.write(bodyPrefix);
    req.write(imageBase64);
    req.end(bodySuffix);
  });
}
