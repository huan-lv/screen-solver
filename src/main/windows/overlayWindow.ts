/**
 * 全屏框选蒙层窗口
 * 
 * 关键属性组合：
 *   fullscreen + transparent + frame: false + alwaysOnTop
 *   创建一个覆盖整个屏幕的透明窗口，Canvas 在上面画半透明遮罩 + 框选矩形
 */
// 新增蒙层随鼠标移动 当鼠标切换到主屏时随之切换
import { BrowserWindow, screen, type Display } from "electron";
import { join } from "path";
//当前蒙层窗口
let overlayWindow: BrowserWindow | null = null;
// 当前蒙层所在的显示器
let overlayDisplay: Display | null = null;
//轮询定时器
let followTimer: ReturnType<typeof setInterval> | null = null;
//轮询间隔
const FOLLOW_CURSOR_INTERVAL_MS = 80;

//创
export function createOverlayWindow(): BrowserWindow {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    closeOverlayWindow();
  }

  overlayDisplay = getCursorDisplay();
  const { x, y, width, height } = overlayDisplay.bounds;

  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    fullscreen: false,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    focusable: true,
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      sandbox: false,
    },
  });

  overlayWindow = win;

  if (process.env["ELECTRON_RENDERER_URL"]) {
    win.loadURL(process.env["ELECTRON_RENDERER_URL"] + "/#/overlay");
  } else {
    win.loadFile(join(__dirname, "../renderer/index.html"), {
      hash: "/overlay",
    });
  }

  win.on("closed", () => {
    if (overlayWindow === win) {
      stopFollowCursorDisplay();
      overlayWindow = null;
      overlayDisplay = null;
    }
  });

  startFollowCursorDisplay();

  return win;
}
//关闭
export function closeOverlayWindow(): void {
  stopFollowCursorDisplay();

  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.close();
  }

  overlayWindow = null;
  overlayDisplay = null;
}
export function getOverlayWindow(): BrowserWindow | null {
  return overlayWindow;
}
export function getOverlayDisplay(): Display | null {
  return overlayDisplay;
}

//根据当前鼠标坐标找到鼠标所在屏幕
function getCursorDisplay(): Display {
  const cursorPoint = screen.getCursorScreenPoint();
  return screen.getDisplayNearestPoint(cursorPoint);
}
//stop
function stopFollowCursorDisplay(): void {
  if (followTimer) {
    clearInterval(followTimer);
    followTimer = null;
  }
}
// 截图模式开始后持续检查鼠标在哪个屏。
function startFollowCursorDisplay(): void {
  stopFollowCursorDisplay();
  followTimer = setInterval(() => {
    const display = getCursorDisplay();
    switchOverlayDisplay(display)
  }, FOLLOW_CURSOR_INTERVAL_MS)
}
//如果鼠标进入了新屏幕，就把 overlayWindow 移动到新屏幕 bounds。
  // 同时通知渲染进程 overlay-display-changed，让 SelectionMask 重置。
function switchOverlayDisplay(display: Display): void {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  if (overlayDisplay?.id === display.id) return;

  overlayDisplay = display;
  overlayWindow.setBounds(display.bounds);

  overlayWindow.webContents.send("overlay-display-changed", {
    id: display.id,
    bounds: display.bounds,
    scaleFactor: display.scaleFactor
  })
}