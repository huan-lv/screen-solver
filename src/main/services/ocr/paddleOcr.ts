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
import { resolvePythonRuntime } from "./pythonRuntime";
import { toOcrResult, type OcrResult } from "./types";
let ocrProcess: ChildProcess | null = null;
const OCR_PORT = 5002;

//
function getPythonScriptPath(file: string): string {
  return app.isPackaged
    ? join(process.resourcesPath, "python", file)
    : join(__dirname, "../../python", file);
}
//
let startPromise: Promise<void> | null = null;
let ready = false;

export function startPaddleOCR(): Promise<void> {
  if (ready && ocrProcess && !ocrProcess.killed) return Promise.resolve();
  if (startPromise) return startPromise;

  const serverPath = getPythonScriptPath("ppocr_server.py");
  let pythonRuntime;
  try {
    pythonRuntime = resolvePythonRuntime("PADDLE_OCR_PYTHON", {
      engineName: "PaddleOCR",
      preferredVersion: "3.11",
    });
  } catch (err) {
    return Promise.reject(err);
  }

  startPromise = new Promise((resolve, reject) => {
    ocrProcess = spawn(pythonRuntime.command, [
      ...pythonRuntime.argsPrefix,
      serverPath,
    ]);

    const timer = setTimeout(() => {
      startPromise = null;
      reject(new Error("PaddleOCR 启动超时"));
    }, 60000);

    ocrProcess.stdout!.on("data", (data: Buffer) => {
      const msg = data.toString().trim();
      if (msg.includes("PaddleOCR ready")) {
        clearTimeout(timer);
        ready = true;
        resolve();
      }
      if (msg) console.log("[PaddleOCR:stdout]", msg);
    });

    ocrProcess.stderr!.on("data", (data) => {
      console.error("[PaddleOCR:stderr]", data.toString().trim());
    });

    ocrProcess.on("error", (err) => {
      clearTimeout(timer);
      ready = false;
      startPromise = null;
      reject(
        new Error(
          `PaddleOCR 启动失败: ${err.message}，Python: ${pythonRuntime.label}`,
        ),
      );
    });

    ocrProcess.on("exit", (code) => {
      console.log("[PaddleOCR] 进程退出, 退出码:", code);
      if (!ready) {
        clearTimeout(timer);
        reject(
          new Error(
            `PaddleOCR 启动失败，进程提前退出，退出码: ${code}，Python: ${pythonRuntime.label}`,
          ),
        );
      }
      ready = false;
      startPromise = null;
      ocrProcess = null;
    });
  });

  return startPromise;
}
//
export function stopPaddleOCR(): void {
  ready = false;
  startPromise = null;
  ocrProcess?.kill();
  ocrProcess = null;
}
//
export function paddleOCR(imageBase64: string): Promise<OcrResult> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ image: imageBase64 });
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: OCR_PORT,
        path: "/ocr",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        },
        timeout: 30000,
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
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
    req.write(body);
    req.end();
  });
}
