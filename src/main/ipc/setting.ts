import dotenv from "dotenv";
import { app } from "electron";
import { join } from "path";
const envPath = app.isPackaged
  ? join(process.resourcesPath, ".env")
  : join(__dirname, "../../.env");
dotenv.config({ path: envPath });
import { ipcMain } from "electron";
import { updateConfig, getActiveProviderId } from "../services/ai/registry";
import {
  enableAutoLaunch,
  disableAutoLaunch,
  isAutoLaunchEnabled,
} from "../services/setting";
export function regSetting(): void {
  ipcMain.handle(
    "settings-update",
    async (_e, providerId: string, apiKeys: Record<string, string>) => {
      updateConfig(providerId, apiKeys);
      return { ok: true };
    },
  );
  ipcMain.handle("settings-get", async () => {
    return { providerId: getActiveProviderId() };
  });
  //
  ipcMain.on("set-auto-launch", (_event, enable) => {
    if (enable) {
      enableAutoLaunch();
    } else {
      disableAutoLaunch();
    }
  });

  ipcMain.handle("get-auto-launch-status", () => {
    return isAutoLaunchEnabled();
  });
}
