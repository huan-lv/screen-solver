import { ipcMain } from "electron";
import { closeFloatWindow, createFloatWindow } from "../windows/floatWindow";

/**
 * 新搜题流程（两步）：
 * 1. OCR 完成 → 'ai-solve' → 悬浮窗显示可编辑文字 → 等用户确认
 * 2. 用户编辑后点"搜题" → 'float-confirm' → 主进程调 AI → 流式推送答案
 */
export function regAI(): void {
  // 保存当前搜题的上下文（在两步之间传递）
  let pendingText = "";
  // Step 1：OCR 提取文字完成，展示可编辑文字给用户
  ipcMain.on("ai-solve", async (_event, text: string) => {
    pendingText = text;
    // 每次新搜题关旧窗开新窗，保证状态干净
    closeFloatWindow();
    await new Promise((r) => setTimeout(r, 100));
    //
    const floatWin = createFloatWindow();
    if (floatWin.webContents.isLoading()) {
      await new Promise<void>((resolve) => {
        const onReady = (event: Electron.IpcMainEvent): void => {
          if (event.sender === floatWin.webContents) {
            ipcMain.removeListener("float-ready", onReady);
            resolve();
          }
        };
        ipcMain.on("float-ready", onReady);
      });
    }

    // 展示文字（可编辑模式），不开始 AI 流
    floatWin.webContents.send("float-question", pendingText, "edit");
  });
}
