import { app } from "electron";
import { getSettingsStore } from "./configStore";
// 本地存储
const AUTO_LAUNCH_KEY = "autoLaunch";
const getStore = getSettingsStore;

export function isAutoLaunchSupported(): boolean {
  return process.platform === "win32" || process.platform === "darwin";
}

/** 开启开机自启动，并把用户选择保存到统一配置存储。 */
export function enableAutoLaunch(): boolean {
  if (!isAutoLaunchSupported()) {
    console.warn("[Settings] 当前平台不支持开机自启动");
    return false;
  }
  // 获取应用可执行文件路径
  const exePath = app.getPath("exe");

  try {
    app.setLoginItemSettings({
      openAtLogin: true,
      path: exePath, // 重要：指定自启动的应用程序路径
      args: ["--hidden"],
      ...(process.platform === "darwin" ? { openAsHidden: true } : {}),
    });
    getStore()?.set(AUTO_LAUNCH_KEY, true);
    return true;
  } catch (error) {
    console.error(
      "[Settings] 开启开机自启动失败:",
      error instanceof Error ? error.message : String(error),
    );
    return false;
  }
}
export function getSavedAutoLaunch(): boolean | undefined {
  const currentStore = getStore();
  if (!currentStore) return undefined;
  try {
    if (!currentStore.has(AUTO_LAUNCH_KEY)) return undefined;
    return currentStore.get(AUTO_LAUNCH_KEY) === true;
  } catch (error) {
    console.warn(
      "[Settings] 读取开机自启配置失败:",
      error instanceof Error ? error.message : String(error),
    );
    return undefined;
  }
}
/** 关闭开机自启动，并同步保存用户选择。 */
export function disableAutoLaunch(): boolean {
  if (!isAutoLaunchSupported()) {
    console.warn("[Settings] 当前平台不支持开机自启动");
    return false;
  }
  const exePath = app.getPath("exe");
  try {
    app.setLoginItemSettings({
      openAtLogin: false,
      path: exePath,
      args: ["--hidden"],
      ...(process.platform === "darwin" ? { openAsHidden: false } : {}),
    });
    getStore()?.set(AUTO_LAUNCH_KEY, false);
    return true;
  } catch (error) {
    console.error(
      "[Settings] 关闭开机自启动失败:",
      error instanceof Error ? error.message : String(error),
    );
    return false;
  }

}

/** 查询操作系统当前记录的开机自启状态。 */
export function isAutoLaunchEnabled(): boolean {
  if (!isAutoLaunchSupported()) return false;
  try {
    const settings = app.getLoginItemSettings({
      path: app.getPath("exe"),
      args: ["--hidden"],
    });
    // Windows 的 executableWillLaunchAtLogin 会忽略 args，可兼容旧版本创建的
    // 不带 --hidden 参数的登录项。
    return process.platform === "win32"
      ? Boolean(settings.openAtLogin || settings.executableWillLaunchAtLogin)
      : settings.openAtLogin;
  } catch (error) {
    console.warn(
      "[Settings] 查询开机自启状态失败:",
      error instanceof Error ? error.message : String(error),
    );
    return false;
  }
}
