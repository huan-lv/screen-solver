/**
 * 自动更新服务 — 基于 electron-updater + GitHub Releases
 *
 * 工作链路：
 *   1. 应用启动后延迟检查一次 GitHub Releases 最新版本；
 *   2. 发现新版本 → 后台下载安装包；
 *   3. 下载完成 → 下次退出应用时自动安装（quitAndInstall）。
 *
 * 开发环境（未打包）下 electron-updater 没有更新源配置，必须显式跳过，
 * 否则每次 dev 启动都会抛 "No update available from xxx" 类错误。
 */
import { app, BrowserWindow } from "electron";
import { autoUpdater } from "electron-updater";

const CHECK_DELAY_MS = 30_000;
let updateInitialized = false;

function sendToMainChannel(channel: string, ...args: unknown[]): void {
  const windows = BrowserWindow.getAllWindows();
  for (const win of windows) {
    if (win.isDestroyed()) continue;
    try {
      win.webContents.send(channel, ...args);
    } catch {
      // 窗口在发送间隙销毁时直接忽略。
    }
  }
}

/**
 * 初始化自动更新。
 *
 * 只在打包后的应用中启用；检查失败（无网络、私有仓库未配 token）只记日志，
 * 绝不阻断主流程。已下载完成的更新会在用户下次退出时安装。
 */
export function setupAutoUpdater(): void {
  if (updateInitialized) return;
  updateInitialized = true;

  // electron-updater 在开发模式下没有 latest.yml 可用。
  if (!app.isPackaged) return;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on("checking-for-update", () => {
    console.log("[Updater] 正在检查更新…");
  });

  autoUpdater.on("update-available", (info) => {
    console.log(`[Updater] 发现新版本: ${info.version}，开始后台下载`);
    sendToMainChannel("update-available", info.version, info.releaseNotes);
  });

  autoUpdater.on("update-not-available", () => {
    console.log("[Updater] 当前已是最新版本");
  });

  autoUpdater.on("download-progress", (progress) => {
    console.log(
      `[Updater] 下载进度: ${progress.percent.toFixed(1)}%`,
    );
  });

  autoUpdater.on("update-downloaded", (info) => {
    console.log(`[Updater] 版本 ${info.version} 已下载完成，退出时自动安装`);
    sendToMainChannel("update-downloaded", info.version);
  });

  autoUpdater.on("error", (err) => {
    console.warn(
      "[Updater] 更新检查失败（不影响正常使用）:",
      err instanceof Error ? err.message : String(err),
    );
  });

  // 延迟到应用稳定后再检查，避免和启动期的数据库/窗口初始化抢资源。
  setTimeout(() => {
    autoUpdater.checkForUpdates().catch((error: unknown) => {
      console.warn(
        "[Updater] 检查更新异常:",
        error instanceof Error ? error.message : String(error),
      );
    });
  }, CHECK_DELAY_MS);
}
