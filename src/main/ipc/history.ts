import { ipcMain, type BrowserWindow } from "electron";
import { getHistoryList, deleteHistoryRecord } from "../services/history";
import { assertTrustedRenderer } from "../services/trustedRenderer";

export function regHistory(getMainWindow: () => BrowserWindow | null): void {
  // 所有历史接口只允许主窗口调用，避免其他 renderer 伪造分页或删除请求。
  ipcMain.handle("history-list", async (event, page = 1, pageSize = 20) => {
    assertTrustedRenderer(event, getMainWindow(), "history-list");
    if (!Number.isInteger(page) || page < 1 || page > 10_000) {
      throw new Error("历史记录页码无效");
    }
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
      throw new Error("历史记录分页大小无效");
    }
    return getHistoryList(page, pageSize);
  });
  ipcMain.handle("history-delete", async (event, id: number) => {
    assertTrustedRenderer(event, getMainWindow(), "history-delete");
    if (!Number.isInteger(id) || id < 1) throw new Error("历史记录 ID 无效");
    return deleteHistoryRecord(id);
  });
}
