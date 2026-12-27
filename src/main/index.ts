/**
 * 应用入口 — 生命周期管理
 *
 * 启动顺序：
 *   dotenv 加载 .env → MySQL 连接验证 → OCR 引擎启动 →
 *   注册所有 IPC handler → 创建主窗口 → 创建托盘
 *
 * 窗口层级：
 *   主窗口 (mainWindow) — 历史记录 / 设置
 *   框选蒙层 (overlayWindow) — 快捷键唤起，全屏透明 Canvas
 *   悬浮窗 (floatWindow) — OCR 编辑 + AI 回答展示
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import dotenv from "dotenv";
import { join } from "path";
import {
  app,
  BrowserWindow,
  ipcMain,
  Tray,
  Menu,
  nativeImage,
  globalShortcut,
  clipboard,
} from "electron";
// 开发环境可从工作区 .env 读取配置；安装包绝不读取 resources/.env，
// 避免把开发机密钥带入安装包后继续生效。
if (!app.isPackaged) {
  dotenv.config({ path: join(__dirname, "../../.env") });
}
import { is } from "@electron-toolkit/utils";
import icon from "../../resources/icon.png?asset";
// IPC 模块注册
import { regCapture } from "./ipc/capture";
import { regAI } from "./ipc/ai";
import { regHistory } from "./ipc/history";
import {
  closeOverlayWindow,
  createOverlayWindow,
  getOverlayWindow,
} from "./windows/overlayWindow";
import { getFloatWindow } from "./windows/floatWindow";
import { secureWindowNavigation } from "./windows/windowSecurity";
import { assertTrustedRenderer } from "./services/trustedRenderer";
import { regShortcuts, unregShortcuts } from "./services/shortcut";


// 数据库连接池 (用于启动时验证)
// 数据库
import { initDatabase, closeDb } from "./services/database";
import { regSetting } from "./ipc/setting";
import { cancelActiveFloatRequest, regFloat } from "./ipc/float";
//
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let startupComplete = false;
let pendingSecondInstanceShow = false;
let quitCleanupPromise: Promise<void> | null = null;
let allowQuitAfterCleanup = false;

// 此监听器属于应用而不是某个主窗口，避免主窗口重建时重复注册。
ipcMain.on("overlay-close", (event) => {
  try {
    assertTrustedRenderer(event, getOverlayWindow(), "overlay-close");
  } catch {
    return;
  }
  closeOverlayWindow();
});

/** 供设置模块调用：开机自启状态变化后重建托盘菜单，使勾选状态同步。 */
export function refreshTray(): void {
  if (tray) createTray();
}

/** 判断应用是否由开机自启或隐藏参数启动，从而决定是否显示主窗口。 */
function wasLaunchedHidden(): boolean {
  if (process.argv.includes("--hidden")) return true;
  if (process.platform !== "darwin") return false;
  try {
    return app.getLoginItemSettings().wasOpenedAsHidden === true;
  } catch {
    return false;
  }
}

/**
 * 创建主窗口，承载历史记录和设置页面。
 *
 * 主窗口默认先隐藏，等 renderer 完成加载后再按启动来源决定是否显示。
 * 开机自启场景保持托盘常驻；用户手动启动或点击托盘时才显示窗口。
 */
function createWindow(showOnReady = false): BrowserWindow {
  const launchHidden = !showOnReady && wasLaunchedHidden();
  const win = new BrowserWindow({
    width: 900,
    height: 670,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: "#f7f8fa",
    ...(process.platform === "linux" ? { icon } : {}),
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

  mainWindow = win;
  secureWindowNavigation(win);
  // × 按钮 / Alt+F4 隐藏到托盘；退出菜单和系统退出由 isQuitting 放行
  win.on("close", (event) => {
    if (!tray || isQuitting) return;
    event.preventDefault();
    win.hide();
  });
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });
  win.once("ready-to-show", () => {
    // 手动启动给用户一个明确入口；开机自启通过 --hidden 保持托盘常驻。
    if (showOnReady || !launchHidden) win.show();
  });

  if (is.dev && process.env["ELECTRON_RENDERER_URL"]) {
    void win.loadURL(process.env["ELECTRON_RENDERER_URL"]).catch((error) => {
      console.error(
        "[Window] 主窗口加载失败:",
        error instanceof Error ? error.message : String(error),
      );
      if (
        !win.isDestroyed() &&
        (showOnReady || !launchHidden)
      ) {
        win.show();
      }
    });
  } else {
    void win.loadFile(join(__dirname, "../renderer/index.html")).catch((error) => {
      console.error(
        "[Window] 主窗口加载失败:",
        error instanceof Error ? error.message : String(error),
      );
      if (
        !win.isDestroyed() &&
        (showOnReady || !launchHidden)
      ) {
        win.show();
      }
    });
  }
  return win;
}
// 申请单实例应用 锁
const gotTheLock = app.requestSingleInstanceLock();

//没有锁代表实例已存在直接退出当前的重复实例
if (!gotTheLock) {
  app.quit();
} else {
  // 第二次启动通常来自快捷方式或安装器。将已经运行但隐藏到托盘的主窗口
  // 恢复出来，而不是让用户误以为程序没有响应。
  app.on("second-instance", () => {
    // app.isReady() 早于数据库、OCR、IPC 初始化完成。若此时收到第二次启动，
    // 先记下请求，等原实例完成启动后再显示原来的主窗口，避免创建重复窗口
    // 并覆盖 mainWindow 引用。
    if (!startupComplete) {
      pendingSecondInstanceShow = true;
      return;
    }
    showMainwindow();
  });

  // ==== 启动 ====
  app.whenReady().then(async () => {
    // Electron 解析 whenReady() 前也可能收到退出请求。若退出流程已经开始，
    // 不再启动数据库、OCR、IPC 等组件。
    if (isQuitting) return;

    // 开发环境提供 F12 和 Ctrl/Cmd+Shift+I 打开开发者工具。
    if (is.dev) {
      globalShortcut.register("F12", () => {
        const focusedWindow = BrowserWindow.getFocusedWindow();
        if (focusedWindow) focusedWindow.webContents.toggleDevTools();
      });
      globalShortcut.register("CommandOrControl+Shift+I", () => {
        const focusedWindow = BrowserWindow.getFocusedWindow();
        if (focusedWindow) focusedWindow.webContents.toggleDevTools();
      });
    }
    // SQLite 初始化
    try {
      await initDatabase();
    } catch (err: any) {
      console.error("[DB] SQLite 初始化失败:", err.message);
    }
    // 用户可能在 sql.js/WASM 初始化期间退出。不要在退出流程中继续
    // 注册 IPC 或创建窗口；closeDb() 会等待尚未完成的初始化并负责收尾。
    if (isQuitting) {
      await closeDb();
      return;
    }
    regCapture(); // 注册截图、复制、保存和 OCR handler。
    regShortcuts(); // 注册 F2/Escape 全局快捷键。
    regAI(() => mainWindow); // 注册主窗口发起的待确认题目流程。
    regHistory(() => mainWindow); // 注册历史记录 CRUD。
    regFloat(); // 注册悬浮窗确认、流式 AI 和窗口控制。
    regSetting(refreshTray, () => mainWindow); // 注册设置和开机自启接口。
    ipcMain.handle("clipboard-write-text", (event, text: string) => {
      assertTrustedRenderer(
        event,
        [mainWindow, getFloatWindow()],
        "clipboard-write-text",
      );
      if (typeof text !== "string") {
        throw new TypeError("剪贴板内容必须是文本");
      }
      if (text.length > 5_000_000) {
        throw new Error("剪贴板内容过大");
      }
      clipboard.writeText(text);
    });
    createWindow();
    try {
      const savedAutoLaunch = getSavedAutoLaunch();
      // 首次运行或用户已经在系统设置中手动配置时，不要强行覆盖系统状态。
      // 只有本地明确保存过 true/false，才把该选择同步到操作系统。
      if (savedAutoLaunch === true) enableAutoLaunch();
      else if (savedAutoLaunch === false) disableAutoLaunch();
    } catch (error) {
      console.error(
        "[Settings] 初始化开机自启失败:",
        error instanceof Error ? error.message : String(error),
      );
    }
    createTray();
    // macOS 从 Dock 重新激活，或主窗口被用户关闭后再次打开时，恢复主窗口。
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow(true);
      else showMainwindow();
    });
    startupComplete = true;
    if (pendingSecondInstanceShow) {
      pendingSecondInstanceShow = false;
      showMainwindow();
    }
    // 打包后启动 30 秒自动检查 GitHub Releases 更新；开发环境内部直接跳过。
    setupAutoUpdater();
    // 启动完成后在空闲时段预热 PaddleOCR。首次冷启动要 import paddle 并
    // 加载模型（1~3 分钟），如果等用户按 F2 才开始，第一次识别会非常慢。
    // 预热完全失败（未装 Python/依赖）时静默跳过，不影响应用本身；退出时
    // before-quit 的 stopPaddleOCR 会负责清理子进程。
    setTimeout(() => {
      if (isQuitting) return;
      startPaddleOCR().catch((error: unknown) => {
        console.log(
          "[OCR] 预热 PaddleOCR 不可用（将在首次截图时按需启动）:",
          error instanceof Error ? error.message : String(error),
        );
      });
    }, 5_000);
  }).catch((error: unknown) => {
    console.error(
      "[App] 应用启动失败:",
      error instanceof Error ? error.message : String(error),
    );
    app.quit();
  });
}
// ============
import {
  enableAutoLaunch,
  disableAutoLaunch,
  isAutoLaunchEnabled,
  getSavedAutoLaunch,
  isAutoLaunchSupported,
} from "./services/setting";
/** 系统托盘菜单包含：开始搜题、显示主窗口、开机自启和退出。 */
/** 创建或重建系统托盘；重建前先销毁旧实例，避免托盘图标重复。 */
function createTray(): void {
  tray?.destroy();
  tray = null;
  try {
    const trayImage = nativeImage.createFromPath(icon);
    // 某些平台无法直接从 asar 路径读取托盘图标。此时仍创建托盘并使用
    // 空图标，避免图标读取失败连带阻断整个应用启动。
    const nextTray = new Tray(
      trayImage.isEmpty() ? nativeImage.createEmpty() : trayImage,
    );
    nextTray.setToolTip("Screen Solver");
    nextTray.setContextMenu(
      Menu.buildFromTemplate([
      {
        label: "开始搜题 (F2)",
        click: () => {
          try {
            createOverlayWindow();
          } catch (error) {
            console.error(
              "[Tray] 创建截图蒙层失败:",
              error instanceof Error ? error.message : String(error),
            );
          }
        },
      },
      { label: "显示主窗口", click: () => showMainwindow() },
      {
        label: "开机自启动",
        type: "checkbox",
        enabled: isAutoLaunchSupported(),
        checked: isAutoLaunchEnabled(),
        click: (menuItem) => {
          try {
            if (menuItem.checked) enableAutoLaunch();
            else disableAutoLaunch();
            createTray(); // 重建托盘，保证 checkbox 与系统实际状态同步。
          } catch (error) {
            console.error(
              "[Settings] 托盘更新开机自启失败:",
              error instanceof Error ? error.message : String(error),
            );
            // 失败时按操作系统实际状态重建菜单，避免勾选框显示错误。
            createTray();
          }
        },
      },
      { type: "separator" },
      {
        label: "退出",
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
      ]),
    );
    nextTray.on("double-click", () => showMainwindow());
    tray = nextTray;
  } catch (error) {
    // Linux/Wayland 或受限远程会话可能没有可用托盘实现。此时保留主窗口，
    // 让应用以普通窗口模式继续运行，不让托盘失败拖垮整个启动流程。
    console.error(
      "[Tray] 创建系统托盘失败，将以普通窗口模式运行:",
      error instanceof Error ? error.message : String(error),
    );
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
  }
}
/** 显示并聚焦主窗口；窗口尚未加载完成时等待 ready-to-show。 */
export function showMainwindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow(true);
    return;
  };
  if (!mainWindow) return;
  if (mainWindow.webContents.isLoading()) {
    mainWindow.once("ready-to-show", () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      mainWindow.show();
      mainWindow.focus();
    });
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }

  mainWindow.show();
  mainWindow.focus();
}

export function getMainWindow(): BrowserWindow | null {
  return mainWindow;
}


import { stopOCR } from "./services/ocr/easyOcr";
import { startPaddleOCR, stopPaddleOCR } from "./services/ocr/paddleOcr";
import { setupAutoUpdater } from "./services/autoUpdater";
// ==== 退出清理 ====
app.on("before-quit", (event) => {
  // Electron 在窗口关闭期间可能多次触发 before-quit。第一次触发时先暂停，
  // 等数据库异步落盘和 OCR/AI 清理结束，再放行一次真正的退出。
  if (allowQuitAfterCleanup) return;
  event.preventDefault();
  if (quitCleanupPromise) return;

  // 普通点关闭会把主窗口隐藏到托盘。真实退出期间设置 isQuitting，
  // 让 BrowserWindow 正常关闭，不再拦截 Electron 的退出序列。
  isQuitting = true;
  unregShortcuts();
  // 最终 SQLite 快照前先停止正在进行的 AI 流。否则流式请求的迟到完成回调
  // 可能与 closeDb() 竞争，在数据库关闭过程中再次写入历史记录。
  cancelActiveFloatRequest();
  stopOCR();
  stopPaddleOCR();
  quitCleanupPromise = closeDb()
    .catch((error) => {
      console.error(
        "[DB] 异步关闭失败:",
        error instanceof Error ? error.message : String(error),
      );
    })
    .finally(() => {
      allowQuitAfterCleanup = true;
      app.quit();
    });
});
app.on("window-all-closed", () => {
  if (tray) return;
  unregShortcuts();
  if (process.platform !== "darwin") app.quit();
});
