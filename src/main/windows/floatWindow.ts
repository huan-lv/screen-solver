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
import { is } from "@electron-toolkit/utils";
import { join } from "path";
import { secureWindowNavigation } from "./windowSecurity";

let floatWindow: BrowserWindow | null = null;
let closingFloatWindow: BrowserWindow | null = null;
const FLOAT_WIDTH = 460;
const FLOAT_HEIGHT = 380;
const FLOAT_MARGIN = 20;

export function createFloatWindow(display?: Electron.Display): BrowserWindow {
  if (floatWindow && !floatWindow.isDestroyed()) {
    floatWindow.focus();
    return floatWindow;
  }

  // display 对象通常来自主进程，但显示器可能在异步流程期间被拔出。
  // 这里重新按 id 查询当前显示器列表，避免过期对象或异常参数把无效坐标
  // 传给 BrowserWindow。
  const displays = screen.getAllDisplays();
  const requestedId =
    display && typeof display.id === "number" && Number.isFinite(display.id)
      ? display.id
      : undefined;
  const targetDisplay =
    (requestedId === undefined
      ? undefined
      : displays.find((candidate) => candidate.id === requestedId)) ??
    screen.getPrimaryDisplay();
  const workArea = targetDisplay.workArea;
  // 远程桌面或小尺寸显示器可能放不下默认悬浮窗。将窗口尺寸限制在当前
  // 工作区内，避免按钮落在屏幕可视区域之外。
  const width = Math.max(1, Math.min(FLOAT_WIDTH, workArea.width));
  const height = Math.max(1, Math.min(FLOAT_HEIGHT, workArea.height));
  const x =
    workArea.x + Math.max(0, workArea.width - width - FLOAT_MARGIN);
  const y =
    workArea.y + Math.min(FLOAT_MARGIN * 4, Math.max(0, workArea.height - height));

  floatWindow = new BrowserWindow({
    width,
    height,
    x,
    y,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true, // 不固定窗口大小，内容自适应
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      navigateOnDragDrop: false,
      devTools: is.dev,
    },
  });
  secureWindowNavigation(floatWindow);

  if (is.dev && process.env["ELECTRON_RENDERER_URL"]) {
    void floatWindow
      .loadURL(process.env["ELECTRON_RENDERER_URL"] + "/#/float")
      .catch((error) => {
        console.error(
          "[Float] 悬浮窗加载失败:",
          error instanceof Error ? error.message : String(error),
        );
      });
  } else {
    void floatWindow
      .loadFile(join(__dirname, "../renderer/index.html"), {
        hash: "/float",
      })
      .catch((error) => {
        console.error(
          "[Float] 悬浮窗加载失败:",
          error instanceof Error ? error.message : String(error),
        );
      });
  }

  const createdWindow = floatWindow;
  createdWindow.on("closed", () => {
    // close() 是异步的。旧窗口触发 closed 前，新流程可能已经创建新窗口；
    // 只有当前共享引用仍指向真正关闭的那个对象时，才能清空引用。
    if (floatWindow === createdWindow) {
      floatWindow = null;
    }
    if (closingFloatWindow === createdWindow) {
      closingFloatWindow = null;
    }
  });
  return createdWindow;
}

/** 返回当前悬浮窗；窗口已销毁时由调用方决定是否重新创建。 */
export function getFloatWindow(): BrowserWindow | null {
  return floatWindow;
}

/** 返回仍在异步关闭中的悬浮窗，便于调用方等待旧窗口完全退出。 */
export function getClosingFloatWindow(): BrowserWindow | null {
  if (closingFloatWindow?.isDestroyed()) {
    closingFloatWindow = null;
  }
  return closingFloatWindow;
}

/**
 * 关闭悬浮窗并记录关闭中的实例。
 *
 * Electron 的 close() 不会同步触发 closed，因此先解除共享引用，允许后续
 * 流程创建新窗口；closed 回调再通过对象比较保护新窗口引用不被旧回调清空。
 */
export function closeFloatWindow(target?: BrowserWindow): void {
  const windowToClose = target ?? floatWindow;
  if (!windowToClose) return;

  // 在请求 Chromium 关闭前解除共享引用，允许后续搜题创建新窗口；上方的
  // closed 回调会校验对象身份，避免旧窗口异步回调误清空新窗口引用。
  if (floatWindow === windowToClose) {
    floatWindow = null;
  }

  if (!windowToClose.isDestroyed()) {
    closingFloatWindow = windowToClose;
    windowToClose.close();
  }
}
