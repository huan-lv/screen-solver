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
const envPath = app.isPackaged
  ? join(process.resourcesPath, ".env")
  : join(__dirname, "../../.env");
dotenv.config({ path: envPath });
import { is } from "@electron-toolkit/utils";
import icon from "../../resources/icon.png?asset";
// IPC 模块注册
import { regCapture } from "./ipc/capture";
import { regAI } from "./ipc/ai";
import { regHistory } from "./ipc/history";
import {
  closeOverlayWindow,
  createOverlayWindow,
} from "./windows/overlayWindow";
import { regShortcuts, unregShortcuts } from "./services/shortcut";


// 数据库连接池 (用于启动时验证)
// 数据库
import { initDatabase, closeDb } from "./services/database";
import { regSetting } from "./ipc/setting";
import { regFloat } from "./ipc/float";
//
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;

/** 供外部模块调用，在自动启动状态变化后重建托盘菜单 */
export function refreshTray(): void {
  if (tray) createTray();
}

/** 创建主窗口 — 历史记录 + 设置页面 */
function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 900,
    height: 670,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: "#f7f8fa",
    ...(process.platform === "linux" ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      sandbox: false,
    },
  });

  ipcMain.on("overlay-close", () => closeOverlayWindow());
  // × 按钮 / Alt+F4 隐藏到托盘，托盘"退出"菜单走 forceQuit 真正退出
  mainWindow.on("close", (event) => {
    if (!tray || (app as any).forceQuit) return;
    event.preventDefault();
    mainWindow?.hide();
  });

  if (is.dev && process.env["ELECTRON_RENDERER_URL"]) {
    mainWindow.loadURL(process.env["ELECTRON_RENDERER_URL"]);
  } else {
    mainWindow.loadFile(join(__dirname, "../renderer/index.html"));
  }
}
// 申请单实例应用 锁
const gotTheLock = app.requestSingleInstanceLock();

//没有锁代表实例已存在直接退出当前的重复实例
if (!gotTheLock) {
  app.exit(0);
} else {
  // ==== 启动 ====
  app.whenReady().then(async () => {
    //F12打开开发者模式
    globalShortcut.register("F12", () => {
      const win = BrowserWindow.getFocusedWindow();
      if (win) {
        win.webContents.toggleDevTools();
      }
    });
    globalShortcut.register("CommandOrControl+Shift+I", () => {
      const win = BrowserWindow.getFocusedWindow();
      if (win) {
        win.webContents.toggleDevTools();
      }
    });
    // SQLite 初始化
    try {
      await initDatabase();
    } catch (err: any) {
      console.error("[DB] SQLite 初始化失败:", err.message);
    }
    regCapture(); // 截图 + OCR handler
    regShortcuts(); // F2 / Esc
    regAI(); // AI 搜题 + 悬浮窗管理 + 设置更新
    regHistory(); // 历史记录 CRUD
    regFloat(); //float
    regSetting(); //设置
    ipcMain.handle("clipboard-write-text", (_event, text: string) => {
      clipboard.writeText(text);
    });
    createWindow();
    const savedAutoLaunch =getSavedAutoLaunch();
    if (savedAutoLaunch) enableAutoLaunch();
    else disableAutoLaunch();
    createTray();
    ipcMain.on("tray:refresh", () => refreshTray());
    // 
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}
// ============
import {
  enableAutoLaunch,
  disableAutoLaunch,
  isAutoLaunchEnabled,
  getSavedAutoLaunch
} from "./services/setting";
/** 系统托盘 — 右键菜单：搜题 / 显示 / 退出 */
/** 创建/重建系统托盘（可重复调用，内部先销毁旧托盘） */
function createTray(): void {
  tray?.destroy();
  const icon = nativeImage.createEmpty();
  tray = new Tray(icon);
  tray.setToolTip("Screen Solver");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "开始搜题 (F2)", click: () => createOverlayWindow() },
      { label: "显示主窗口", click: () => showMainwindow() },
      {
        label: "开机自启动",
        type: "checkbox",
        checked: isAutoLaunchEnabled(),
        click: (menuItem) => {
          if (menuItem.checked) enableAutoLaunch();
          else disableAutoLaunch();
          createTray(); // 重建托盘，保证 checkbox 同步
        },
      },
      { type: "separator" },
      {
        label: "退出",
        click: () => { (app as any).forceQuit = true; app.quit(); },
      },
    ]),
  );
  tray.on("double-click", () => showMainwindow());
}
//确保显示主窗口 
function showMainwindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
  };
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }

  mainWindow.show();
  mainWindow.focus();
}


import { stopOCR } from "./services/ocr/easyOcr";
import { stopPaddleOCR } from "./services/ocr/paddleOcr";
// ==== 退出清理 ====
app.on("before-quit", () => {
  stopOCR();
  stopPaddleOCR();
  closeDb();
});
app.on("window-all-closed", () => {
  if (tray) return;
  unregShortcuts();
  if (process.platform !== "darwin") app.quit();
});
