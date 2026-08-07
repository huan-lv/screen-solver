import dotenv from "dotenv";
import { app } from "electron";
import { join } from "path";
import Store from "electron-store"
const envPath = app.isPackaged
  ? join(process.resourcesPath, ".env")
  : join(__dirname, "../../.env");
dotenv.config({ path: envPath });
// 本地存储
const store = new Store()
const AUTO_LAUNCH_KEY = "autoLaunch";
// 开启开机自启
export function enableAutoLaunch(): void {
  // 获取应用可执行文件路径
  const exePath = app.getPath("exe");

  app.setLoginItemSettings({
    openAtLogin: true,
    path: exePath, // 重要：指定自启动的应用程序路径
    args: [], // 可传入命令行参数，如 ['--hidden']
  });
  store.set(AUTO_LAUNCH_KEY, true)
}
export function getSavedAutoLaunch(): boolean {
  return store.get(AUTO_LAUNCH_KEY, false) as boolean;
}
// 关闭开机自启
export function disableAutoLaunch(): void {
  const exePath = app.getPath("exe");
  app.setLoginItemSettings({
    openAtLogin: false,
    path: exePath,
    args: [],
  });
  store.set(AUTO_LAUNCH_KEY, false)

}

// 查询当前是否已开启自启
export function isAutoLaunchEnabled(): boolean {
  return app.getLoginItemSettings({
    path: app.getPath("exe"),
    args: []
  }).openAtLogin;
}
