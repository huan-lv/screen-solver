import { ipcMain } from "electron";
import { getHistoryList, deleteHistoryRecord } from "../services/history";

export function regHistory(): void {
  ipcMain.handle("history-list", async (_e, page = 1, pageSize = 20) =>
    getHistoryList(page, pageSize),
  );
  ipcMain.handle("history-delete", async (_e, id: number) =>
    deleteHistoryRecord(id),
  );
}
