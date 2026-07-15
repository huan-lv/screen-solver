import { ipcMain } from "electron";
import { solve } from "../services/ai/router";
import { createOverlayWindow } from "../windows/overlayWindow";
import { saveHistoryRecord } from "../services/history";
import { getActiveProviderId } from "../services/ai/registry";
import { createFloatWindow, closeFloatWindow } from "../windows/floatWindow";
export function regFloat(): void {
  let isStreaming = false;
  // Step 2：用户确认/编辑后点击"搜题"，真正调 AI
  ipcMain.on("float-confirm", async (_event, finalText: string) => {
    const providerId = getActiveProviderId();
    const floatWin = createFloatWindow(); // 获取已有的悬浮窗

    // 更新题目文字（可能被编辑过）
    floatWin.webContents.send("float-question", finalText, "view");

    // 开始 AI 流
    let fullResponse = "";
    isStreaming = true;
    try {
      for await (const token of solve(finalText, providerId)) {
        if (!isStreaming) break;
        fullResponse += token;
        //发送当前ai回答的token 主---渲染
        floatWin.webContents.send("ai-token", token);
      }
      floatWin.webContents.send("ai-done");

      try {
        saveHistoryRecord({
          questionText: finalText,
          answerText: fullResponse,
          provider: providerId,
        });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } catch (err: any) {
        console.error("[History] 保存失败:", err.message);
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (err: any) {
      floatWin.webContents.send("ai-error", err.message);
    }
    isStreaming = false;
  });

  ipcMain.on("ai-stop", () => {
    isStreaming = false;
  });
  ipcMain.on("float-close", () => {
    closeFloatWindow();
  });

  ipcMain.on("float-continue", () => {
    closeFloatWindow();
    setTimeout(() => createOverlayWindow(), 150);
  });
}
