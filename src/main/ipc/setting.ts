import { ipcMain, type BrowserWindow } from "electron";
import {
  updateConfig,
  getActiveProviderId,
  getProvider,
  getProviderBaseURLs,
  getBaiduCredentials,
  updateBaiduCredentials,
  isSecureStorageAvailable,
} from "../services/ai/registry";
import { assertTrustedRenderer } from "../services/trustedRenderer";
import {
  enableAutoLaunch,
  disableAutoLaunch,
  isAutoLaunchEnabled,
  isAutoLaunchSupported,
} from "../services/setting";
export function regSetting(
  onTrayRefresh: () => void,
  getMainWindow: () => BrowserWindow | null,
): void {
  // 设置接口只服务于主窗口；敏感凭据的实际校验和加密由 registry 统一处理。
  ipcMain.handle(
    "settings-update",
    async (
      event,
      providerId: string,
      apiKeys: Record<string, string>,
      baseURL?: string,
      baiduCredentials?: { apiKey?: string; secretKey?: string },
    ) => {
      assertTrustedRenderer(event, getMainWindow(), "settings-update");
      if (baiduCredentials !== undefined) {
        if (
          !baiduCredentials ||
          typeof baiduCredentials !== "object" ||
          Array.isArray(baiduCredentials)
        ) {
          throw new TypeError("百度 OCR 凭据格式无效");
        }
        if (
          (baiduCredentials.apiKey !== undefined &&
            typeof baiduCredentials.apiKey !== "string") ||
          (baiduCredentials.secretKey !== undefined &&
            typeof baiduCredentials.secretKey !== "string")
        ) {
          throw new TypeError("百度 OCR 凭据必须是文本");
        }
        if (
          (baiduCredentials.apiKey?.trim().length ?? 0) > 4096 ||
          (baiduCredentials.secretKey?.trim().length ?? 0) > 4096
        ) {
          throw new Error("百度 OCR 凭据长度超出限制");
        }
      }
      // 先校验完整 payload，再修改任意一组配置，避免 OCR 凭据异常时只保存
      // 了 AI 配置而留下半完成状态。
      updateConfig(providerId, apiKeys, baseURL);
      if (baiduCredentials !== undefined) {
        updateBaiduCredentials(baiduCredentials);
      }
      return { ok: true };
    },
  );
  ipcMain.handle("settings-get", async (event) => {
    assertTrustedRenderer(event, getMainWindow(), "settings-get");
    const providerId = getActiveProviderId();
    const baidu = getBaiduCredentials();
    const baseURLs = getProviderBaseURLs();
    return {
      providerId,
      baseURL: baseURLs[providerId] || getProvider(providerId).baseURL,
      baseURLs,
      baiduConfigured: Boolean(baidu.apiKey && baidu.secretKey),
      secureStorageAvailable: isSecureStorageAvailable(),
      autoLaunchSupported: isAutoLaunchSupported(),
    };
  });
  //
  ipcMain.handle("set-auto-launch", (event, enable) => {
    assertTrustedRenderer(event, getMainWindow(), "set-auto-launch");
    if (typeof enable !== "boolean") {
      throw new TypeError("开机自启参数无效");
    }
    if (!isAutoLaunchSupported()) return false;
    if (enable) enableAutoLaunch();
    else disableAutoLaunch();
    onTrayRefresh();
    return isAutoLaunchEnabled();
  });

  ipcMain.handle("get-auto-launch-status", (event) => {
    assertTrustedRenderer(event, getMainWindow(), "get-auto-launch-status");
    return isAutoLaunchEnabled();
  });
}
