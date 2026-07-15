import { ipcMain } from "electron";
import { getHistoryList, deleteHistory } from "../services/history";
//reg
export function regHistory(): void {
  ipcMain.handle("history-list", async (_default, page = 1, pageSize = 20) =>
    getHistoryList(page, pageSize),
  );
  //
  ipcMain.handle("history-delete", async (_e, id: number) => deleteHistory(id));
}
