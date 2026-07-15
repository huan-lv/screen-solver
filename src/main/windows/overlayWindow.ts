/**
 * 全屏框选蒙层窗口
 *
 * 关键属性组合：
 *   fullscreen + transparent + frame: false + alwaysOnTop
 *   创建一个覆盖整个屏幕的透明窗口，Canvas 在上面画半透明遮罩 + 框选矩形
 */
import { BrowserWindow, screen } from "electron";
import { join } from "path";

let overlayWindow: BrowserWindow | null = null;

export function createOverlayWindow(): BrowserWindow {
  // 已有则先关再建，保证干净状态
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.close();
    overlayWindow = null;
  }

  const { x, y, width, height } = screen.getPrimaryDisplay().bounds;

  overlayWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    fullscreen: true,
    transparent: true, // 背景透明 → 能看到桌面
    frame: false, // 无边框
    alwaysOnTop: true, // 置顶
    skipTaskbar: true, // 不污染任务栏
    resizable: false,
    focusable: true, // 可接收键盘事件 (Esc)
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      sandbox: false,
    },
  });

  if (process.env["ELECTRON_RENDERER_URL"]) {
    overlayWindow.loadURL(process.env["ELECTRON_RENDERER_URL"] + "/#/overlay");
  } else {
    overlayWindow.loadFile(join(__dirname, "../renderer/index.html"), {
      hash: "/overlay",
    });
  }

  overlayWindow.on("closed", () => {
    overlayWindow = null;
  });
  return overlayWindow;
}

export function closeOverlayWindow(): void {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.close();
    overlayWindow = null;
  }
}

export function getOverlayWindow(): BrowserWindow | null {
  return overlayWindow;
}
