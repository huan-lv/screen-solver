import { ipcMain } from "electron";
import { closeFloatWindow, createFloatWindow } from "../windows/floatWindow";

/**
 * 新搜题流程（两步）：
 * 1. OCR 完成 → 'ai-solve' → 悬浮窗显示可编辑文字 → 等用户确认
 * 2. 用户编辑后点"搜题" → 'float-confirm' → 主进程调 AI → 流式推送答案
 */
export function regAI(): void {
  // Step 1：OCR 提取文字完成，展示可编辑文字给用户
  ipcMain.on("ai-solve", async (_event, text: string, display) => {
    await showQuestionForEdit(text, display);
  });
}
//展示提取文字成功后 确认搜题内容的页面
export async function showQuestionForEdit(text: string, display): Promise<void> {
  closeFloatWindow();
  await new Promise((r) => setTimeout(r, 100));

  const floatWin = createFloatWindow(display);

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

  floatWin.webContents.send("float-question", text, "edit");
}
