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
import { resolvePythonRuntime } from "./pythonRuntime";
import { toOcrResult, type OcrResult } from "./types";
let ocrProcess: ChildProcess | null = null;
//启动状态
let startPromise: Promise<void> | null = null;
let ready = false;
const OCR_PORT = 5001;
//
function getPythonScriptPath(file: string): string {
  return app.isPackaged
    ? join(process.resourcesPath, "python", file)
    : join(__dirname, "../../python", file);
}
/** 启动 EasyOCR Python 服务（开发环境 Python base 环境） */
export function startOCR(): Promise<void> {
  if (ready && ocrProcess && !ocrProcess.killed) return Promise.resolve();
  if (startPromise) return startPromise;

  const serverPath = getPythonScriptPath("ocr_server.py");
  let pythonRuntime;
  try {
    pythonRuntime = resolvePythonRuntime("EASY_OCR_PYTHON", {
      engineName: "EasyOCR",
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
      reject(new Error("EasyOCR 启动超时"));
    }, 60000);

    ocrProcess.stdout!.on("data", (data: Buffer) => {
      const msg = data.toString().trim();

      if (msg.includes("EasyOCR ready")) {
        clearTimeout(timer);
        ready = true;
        resolve();
      }

      if (msg) console.log("[EasyOCR:stdout]", msg);
    });

    ocrProcess.stderr!.on("data", (data) => {
      console.error("[EasyOCR:stderr]", data.toString().trim());
    });

    ocrProcess.on("error", (err) => {
      clearTimeout(timer);
      ready = false;
      startPromise = null;
      reject(
        new Error(
          `EasyOCR 启动失败: ${err.message}，Python: ${pythonRuntime.label}`,
        ),
      );
    });

    ocrProcess.on("exit", (code) => {
      console.log("[EasyOCR] 进程退出, 退出码:", code);
      if (!ready) {
        clearTimeout(timer);
        reject(
          new Error(
            `EasyOCR 启动失败，进程提前退出，退出码: ${code}，Python: ${pythonRuntime.label}`,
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

export function stopOCR(): void {
  ready = false;
  startPromise = null;
  ocrProcess?.kill();
  ocrProcess = null;
}

/** 调用 EasyOCR HTTP 接口识别文字 */
export function recognize(imageBase64: string): Promise<OcrResult> {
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
            reject(new Error("EasyOCR 解析响应失败"));
          }
        });
      },
    );
    req.setTimeout(30000, () => {
      req.destroy(new Error("EasyOCR 请求超时"));
    });
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}
