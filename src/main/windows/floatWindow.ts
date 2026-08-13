/**
 * AI 答案悬浮窗 — 置顶、不可缩放、无边框
 *
 * 窗口内容分两阶段：
 *   1. 编辑模式 — OCR 文字可修改，用户点"确认搜题"触发 AI
 *   2. 查看模式 — 题目只读 + AI 流式回答
 *
 * 每次新搜题关闭旧窗重建，保证 UI 状态干净
 */
import { BrowserWindow, screen } from "electron";
import { join } from "path";

let floatWindow: BrowserWindow | null = null;

export function createFloatWindow(display?): BrowserWindow {
  if (floatWindow && !floatWindow.isDestroyed()) {
    floatWindow.focus();
    return floatWindow;
  }

  const targetDisplay = display ?? screen.getPrimaryDisplay();
  const workArea = targetDisplay.workArea;

  floatWindow = new BrowserWindow({
    width: 460,
    height: 380,
    x: workArea.x + workArea.width - 480,
    y: workArea.y + 80,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true, // 不固定窗口大小，内容自适应
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      sandbox: false,
    },
  });

  if (process.env["ELECTRON_RENDERER_URL"]) {
    floatWindow.loadURL(process.env["ELECTRON_RENDERER_URL"] + "/#/float");
  } else {
    floatWindow.loadFile(join(__dirname, "../renderer/index.html"), {
      hash: "/float",
    });
  }

  floatWindow.on("closed", () => {
    floatWindow = null;
  });
  return floatWindow;
}

export function getFloatWindow(): BrowserWindow | null {
  return floatWindow;
}

export function closeFloatWindow(): void {
  if (floatWindow && !floatWindow.isDestroyed()) {
    floatWindow.close();
    floatWindow = null;
  }
}
