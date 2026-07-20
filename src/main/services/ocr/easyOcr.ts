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

let ocrProcess: ChildProcess | null = null;
const OCR_PORT = 5001;
const PYTHON_PATH = process.env.EASY_OCR_PYTHON || "python";

/** 启动 EasyOCR Python 服务（开发环境 Python base 环境） */
export function startOCR(): Promise<void> {
  return new Promise((resolve, reject) => {
    const serverPath = join(__dirname, "../../python/ocr_server.py");
    ocrProcess = spawn(PYTHON_PATH, [serverPath]);

    const timer = setTimeout(
      () => reject(new Error("EasyOCR 启动超时")),
      60000,
    );

    // 等 Python 打印 "PaddleOCR ready" 字符串确认启动成功
    ocrProcess.stdout!.on("data", (data: Buffer) => {
      const msg = data.toString().trim();
      if (msg.includes("EasyOCR ready"))  {
        clearTimeout(timer);
        resolve();
      }
      if (msg) console.log("[OCR:stdout]", msg);
    });

    ocrProcess.stderr!.on("data", (data) => {
      console.error("[OCR:stderr]", data.toString().trim());
    });
    ocrProcess.on("error", (err) => reject(err));
    ocrProcess.on("exit", (code) => {
      console.log("[OCR] EasyOCR 进程退出, 退出码:", code);
    });
  });
}

export function stopOCR(): void {
  ocrProcess?.kill();
}

/** 调用 EasyOCR HTTP 接口识别文字 */
export function recognize(imageBase64: string): Promise<{ text: string }> {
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
            resolve(JSON.parse(data));
          } catch {
            reject(new Error("EasyOCR 解析响应失败"));
          }
        });
      },
    );
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}
