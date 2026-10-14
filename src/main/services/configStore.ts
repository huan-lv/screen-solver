import Store from "electron-store";

/**
 * 主进程共用的单个 electron-store 文件结构。
 *
 * 必须复用同一个 Store 实例：electron-store 会把 JSON 文档快照保存在内存中，
 * 多个实例可能用旧快照互相覆盖，例如保存 autoLaunch 时抹掉刚写入的 API Key。
 * 所有设置服务都应通过 getSettingsStore() 获取实例。
 */
export type AppSettings = {
  activeProvider?: string;
  apiKeys?: Record<string, string>;
  baseURLs?: Record<string, string>;
  secrets?: Record<string, string>;
  autoLaunch?: boolean;
};

let store: Store<AppSettings> | null = null;
let storeInitFailed = false;

/** 返回主进程唯一的配置 Store；初始化失败时返回 null 并使用内存配置。 */
export function getSettingsStore(): Store<AppSettings> | null {
  if (store || storeInitFailed) return store;

  try {
    // 允许 electron-store 从截断的 JSON 中恢复，避免在 app.whenReady() 创建
    // 窗口前直接抛错。若 userData 只读，当前运行仍可通过内存值继续工作。
    store = new Store<AppSettings>({ clearInvalidConfig: true });
  } catch (error) {
    storeInitFailed = true;
    console.error(
      "[Settings] 本地配置不可用，将仅使用内存配置:",
      error instanceof Error ? error.message : String(error),
    );
  }

  return store;
}
