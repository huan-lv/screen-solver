/**
 * 全屏框选蒙层窗口
 * 
 * 关键属性组合：
 *   fullscreen + transparent + frame: false + alwaysOnTop
 *   创建一个覆盖整个屏幕的透明窗口，Canvas 在上面画半透明遮罩 + 框选矩形
 */
// 新增蒙层随鼠标移动 当鼠标切换到主屏时随之切换
import { BrowserWindow, ipcMain, screen } from "electron";
import { join } from "path";
//当前蒙层窗口
let overlayWindow: BrowserWindow | null = null;
let overlayBounds: Electron.Rectangle | null = null;
export function getOverlayBounds(): Electron.Rectangle | null {
  return overlayBounds;
}
//获取整个屏幕的大小
function getAllBounds(): Electron.Rectangle {
  //(数组)每个屏幕的属性
  const displays = screen.getAllDisplays();
  //display.map(display=>display.bounds.x)返回数组 找到所有屏幕中的最小左上角坐标
  const left = Math.min(...displays.map(display => display.bounds.x))
  const top = Math.min(...displays.map((display) => display.bounds.y));
  //同理 找到最大的右下角坐标
  const right = Math.max(...displays.map((display) => display.bounds.x + display.bounds.width));
  const bottom = Math.max(...displays.map((display) => display.bounds.y + display.bounds.height));

  return {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top
  }
}
//创
export function createOverlayWindow(): BrowserWindow {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    closeOverlayWindow();
  }

  overlayBounds = getAllBounds();
  const { x, y, width, height } = overlayBounds
  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    fullscreen: false,
    fullscreenable: false,
    show: false,
    transparent: true,
    backgroundColor: "#00000000",
    enableLargerThanScreen: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    focusable: true,
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      sandbox: false,
    },
  });
  win.setBounds({ x, y, width, height }, false);
  win.setResizable(false);
  overlayWindow = win;
  const showWhenMaskReady = (): void => {
    if (overlayWindow !== win || win.isDestroyed() || win.isVisible()) return;
    win.show();
    win.focus();
  };
  const onOverlayReady = (event: Electron.IpcMainEvent): void => {
    if (event.sender !== win.webContents) return;
    ipcMain.removeListener("overlay-ready", onOverlayReady);
    showWhenMaskReady();
  };
  ipcMain.on("overlay-ready", onOverlayReady);
  //判断生产还是开发 然后加载overlay页面
  if (process.env["ELECTRON_RENDERER_URL"]) {
    win.loadURL(process.env["ELECTRON_RENDERER_URL"] + "/#/overlay");
  } else {
    win.loadFile(join(__dirname, "../renderer/index.html"), {
      hash: "/overlay",
    });
  }
  win.on("closed", () => {
    ipcMain.removeListener("overlay-ready", onOverlayReady);
    if (overlayWindow === win) {
      overlayWindow = null;
      overlayBounds = null;
    }
  });
  return win;
}
//关闭
export function closeOverlayWindow(): void {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.close();
  }
  overlayBounds = null;
  overlayWindow = null;
}
export function getOverlayWindow(): BrowserWindow | null {
  return overlayWindow;
}
