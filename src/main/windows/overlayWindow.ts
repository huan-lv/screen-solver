/**
 * 全屏框选蒙层窗口
 *
 * 关键属性组合：
 *   fullscreen + transparent + frame: false + alwaysOnTop
 *   创建一个覆盖整个屏幕的透明窗口，Canvas 在上面画半透明遮罩 + 框选矩形
 */
// 蒙层覆盖的是整个虚拟桌面，而不是某一块物理屏幕。
import { BrowserWindow, ipcMain, screen } from "electron";
import { is } from "@electron-toolkit/utils";
import { join } from "path";
import { secureWindowNavigation } from "./windowSecurity";
import { assertTrustedRenderer } from "../services/trustedRenderer";
// 当前正在使用的蒙层窗口。
let overlayWindow: BrowserWindow | null = null;
let overlayBounds: Electron.Rectangle | null = null;
// BrowserWindow.close() 是异步的。关闭期间保留单独引用，避免用户快速
// 连按 F2 或托盘菜单时，在旧窗口真正销毁前又创建第二个抢占输入的蒙层。
let closingOverlayWindow: BrowserWindow | null = null;
let reopenAfterClose = false;
let reopenListenerAttached = false;
const OVERLAY_READY_TIMEOUT_MS = 10_000;

/** 返回蒙层覆盖的虚拟桌面范围，供主进程把局部选区换算成全局坐标。 */
export function getOverlayBounds(): Electron.Rectangle | null {
  return overlayBounds;
}

/**
 * 计算所有显示器 bounds 的并集。
 *
 * Electron 的显示器坐标可能出现负数，例如副屏位于主屏左侧或上方。
 * 因此不能从 `(0, 0)` 开始累加，也不能只使用主屏尺寸，必须同时求出
 * 最小左/上坐标和最大右/下坐标，才能得到完整的虚拟桌面矩形。
 */
function getAllBounds(): Electron.Rectangle {
  const displays = screen.getAllDisplays();
  if (displays.length === 0) {
    throw new Error("未检测到可用显示器，无法创建截图蒙层");
  }
  // 找到所有屏幕中的最小左上角坐标。
  const left = Math.min(...displays.map(display => display.bounds.x))
  const top = Math.min(...displays.map((display) => display.bounds.y));
  // 找到所有屏幕中的最大右下角坐标。
  const right = Math.max(...displays.map((display) => display.bounds.x + display.bounds.width));
  const bottom = Math.max(...displays.map((display) => display.bounds.y + display.bounds.height));

  return {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top
  }
}

/**
 * 创建或复用跨屏透明蒙层。
 *
 * 创建时先允许窗口跨越多个屏幕并设置完整 bounds，随后再锁定原生缩放。
 * 这样既能覆盖带负坐标的虚拟桌面，又能避免无边框窗口出现系统边缘缩放区域。
 * 窗口不会在 `ready-to-show` 时立即显示，而是等待 Vue 的 `overlay-ready`
 * 握手，确保 Canvas 已挂载并完成首帧初始化。
 */
export function createOverlayWindow(): BrowserWindow {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    // 重复的托盘/F2 请求应当保持幂等。旧透明窗口尚未触发 closed 时，
    // 创建替代窗口会短暂出现两个覆盖所有屏幕、同时抢占输入的蒙层。
    overlayWindow.focus();
    return overlayWindow;
  }

  if (closingOverlayWindow) {
    if (!closingOverlayWindow.isDestroyed()) {
      // Escape/F2 可能在旧蒙层关闭动画尚未完成时再次到达。只排队一次，
      // 等 closed 后重建新蒙层，避免一直返回一个已经在关闭中的隐藏窗口。
      reopenAfterClose = true;
      if (!reopenListenerAttached) {
        reopenListenerAttached = true;
        const closing = closingOverlayWindow;
        closing.once("closed", () => {
          reopenListenerAttached = false;
          if (!reopenAfterClose) return;
          reopenAfterClose = false;
          try {
            createOverlayWindow();
          } catch (error) {
            console.error(
              "[Overlay] 关闭旧蒙层后重建失败:",
              error instanceof Error ? error.message : String(error),
            );
          }
        });
      }
      return closingOverlayWindow;
    }
    closingOverlayWindow = null;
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
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      navigateOnDragDrop: false,
      devTools: is.dev,
    },
  });
  secureWindowNavigation(win);
  win.setBounds({ x, y, width, height }, false);
  win.setResizable(false);
  overlayWindow = win;
  let readyTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
    readyTimer = null;
    if (overlayWindow !== win || win.isDestroyed()) return;
    console.error("[Overlay] 蒙层渲染器就绪超时，已关闭窗口");
    closeOverlayWindow();
  }, OVERLAY_READY_TIMEOUT_MS);
  const showWhenMaskReady = (): void => {
    if (overlayWindow !== win || win.isDestroyed() || win.isVisible()) return;
    win.show();
    win.focus();
  };

  // 只接受当前窗口主 frame 发出的 ready 信号，防止旧页面或子 frame
  // 误触发显示逻辑。
  const onOverlayReady = (event: Electron.IpcMainEvent): void => {
    try {
      assertTrustedRenderer(event, win, "overlay-ready");
    } catch {
      return;
    }
    if (readyTimer !== null) {
      clearTimeout(readyTimer);
      readyTimer = null;
    }
    ipcMain.removeListener("overlay-ready", onOverlayReady);
    showWhenMaskReady();
  };
  ipcMain.on("overlay-ready", onOverlayReady);
  // 开发环境使用 Vite 地址，打包环境直接加载 renderer/index.html。
  if (is.dev && process.env["ELECTRON_RENDERER_URL"]) {
    void win
      .loadURL(process.env["ELECTRON_RENDERER_URL"] + "/#/overlay")
      .catch((error) => {
        console.error(
          "[Overlay] 蒙层加载失败:",
          error instanceof Error ? error.message : String(error),
        );
        if (overlayWindow === win) closeOverlayWindow();
      });
  } else {
    void win
      .loadFile(join(__dirname, "../renderer/index.html"), {
        hash: "/overlay",
      })
      .catch((error) => {
        console.error(
          "[Overlay] 蒙层加载失败:",
          error instanceof Error ? error.message : String(error),
        );
        if (overlayWindow === win) closeOverlayWindow();
      });
  }
  win.on("closed", () => {
    if (readyTimer !== null) {
      clearTimeout(readyTimer);
      readyTimer = null;
    }
    ipcMain.removeListener("overlay-ready", onOverlayReady);
    if (overlayWindow === win) {
      overlayWindow = null;
      overlayBounds = null;
    }
    if (closingOverlayWindow === win) closingOverlayWindow = null;
  });
  return win;
}

/**
 * 关闭当前蒙层。
 *
 * 先清空“当前窗口”引用，再把窗口放入 closing 引用中。这样新的调用可以
 * 判断出旧窗口正在关闭；同时 closed 回调会通过对象比较，避免误清空新窗口。
 */
export function closeOverlayWindow(): void {
  const windowToClose = overlayWindow;
  // 显式取消/关闭应当覆盖之前排队的重开请求，否则旧窗口触发 closed 时，
  // 可能把用户刚刚取消的蒙层又重新创建出来。
  reopenAfterClose = false;
  overlayBounds = null;
  overlayWindow = null;

  if (windowToClose && !windowToClose.isDestroyed()) {
    closingOverlayWindow = windowToClose;
    windowToClose.close();
  } else if (closingOverlayWindow?.isDestroyed()) {
    closingOverlayWindow = null;
  }
}
export function getOverlayWindow(): BrowserWindow | null {
  return overlayWindow;
}

/** 返回仍在异步关闭中的透明蒙层，供截图流程等待 closed 事件。 */
export function getClosingOverlayWindow(): BrowserWindow | null {
  if (closingOverlayWindow?.isDestroyed()) {
    closingOverlayWindow = null;
  }
  return closingOverlayWindow;
}
