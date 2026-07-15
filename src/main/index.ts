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
} from "electron";
const envPath = app.isPackaged
  ? join(process.resourcesPath, ".env")
  : join(__dirname, "../../.env");
dotenv.config({ path: envPath });
import { is } from "@electron-toolkit/utils";
import icon from "../../resources/icon.png?asset";
import Store from "electron-store";
//store
const store = new Store();
// IPC 模块注册
import { regCapture } from "./ipc/capture";
import { regAI } from "./ipc/ai";
import { regHistory } from "./ipc/history";
import {
  closeOverlayWindow,
  createOverlayWindow,
} from "./windows/overlayWindow";
import { regShortcuts, unregShortcuts } from "./services/shortcut";

// OCR 三层引擎
import { startOCR, stopOCR } from "./services/ocr/easyOcr"; // Tier 3: EasyOCR
import { startPaddleOCR, stopPaddleOCR } from "./services/ocr/paddleOcr"; // Tier 2: PaddleOCR

// 数据库连接池 (用于启动时验证)
import { pool } from "./services/database";
import { regSetting } from "./ipc/setting";
import { regFloat } from "./ipc/float";
//
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;

/** 创建主窗口 — 历史记录 + 设置页面 */
function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 900,
    height: 670,
    show: false,
    autoHideMenuBar: true,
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

//
function getAutoLaunchStatus(): boolean {
  return app.getLoginItemSettings().openAtLogin;
}

function setAutoLaunch(enable: boolean): void {
  // 开发环境下不实际操作，避免污染系统
  if (!app.isPackaged) {
    console.warn("开发环境不支持真正的自启动设置");
    return;
  }

  app.setLoginItemSettings({
    openAtLogin: enable,
    path: app.getPath("exe"), // 关键：指定打包后的 exe 路径
  });

  // 持久化用户的选择
  store.set("autoLaunch", enable);
}
/** 系统托盘 — 右键菜单：搜题 / 显示 / 退出 */
function createTray(): void {
  const icon = nativeImage.createEmpty();
  tray = new Tray(icon);
  tray.setToolTip("Screen Solver11");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: "开始搜题",
        click: () => createOverlayWindow(),
      },
      {
        label: "显示主窗口",
        click: () => BrowserWindow.getAllWindows()[0]?.show(),
      },
      {
        label: "开机自启动",
        type: "checkbox",
        checked: getAutoLaunchStatus(),
        click: (menuItem) => {
          const newStatus = menuItem.checked;
          setAutoLaunch(newStatus);
          // 注意：setAutoLaunch 内部已更新系统设置，
          // menuItem.checked 会自动因用户点击而切换，
          // 但为了确保一致性，可以在操作后再次确认状态
          // 如果操作失败，可以回滚 checked 状态
          if (app.isPackaged) {
            // 短暂延迟后读取实际状态，确保设置生效
            setTimeout(() => {
              menuItem.checked = getAutoLaunchStatus();
            }, 100);
          }
        },
      },
      { type: "separator" },
      {
        label: "退出",
        click: () => {
          (app as any).forceQuit = true;
          app.quit();
        },
      },
    ]),
  );
  tray.on("double-click", () => BrowserWindow.getAllWindows()[0]?.show());
}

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
  // MySQL 连接验证
  try {
    const [rows] = await pool.execute("SELECT 1 + 1 AS result");
    console.log("[DB] MySQL 连接成功, 测试结果:", (rows as any)[0].result);
  } catch (err: any) {
    console.error("[DB] MySQL 连接失败:", err.message);
  }

  // OCR 引擎启动 (Tier 3 EasyOCR + Tier 2 PaddleOCR)
  startOCR().then(() => console.log("[OCR] EasyOCR ready"));
  startPaddleOCR()
    .then(() => console.log("[OCR] PaddleOCR ready"))
    .catch((err: any) => console.log("[OCR] PaddleOCR 不可用:", err.message));

  regCapture(); // 截图 + OCR handler
  regShortcuts(); // Alt+Shift+Q / Esc
  regAI(); // AI 搜题 + 悬浮窗管理 + 设置更新
  regHistory(); // 历史记录 CRUD
  regFloat(); //float
  regSetting(); //设置
  createWindow();
  const savedAutoLaunch = store.get("autoLaunch", true) as boolean; // 默认开启
  setAutoLaunch(savedAutoLaunch);
  createTray();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// ==== 退出清理 ====
app.on("before-quit", () => {
  stopOCR();
  stopPaddleOCR();
});
app.on("window-all-closed", () => {
  if (tray) return;
  unregShortcuts();
  if (process.platform !== "darwin") app.quit();
});
