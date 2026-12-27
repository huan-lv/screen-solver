import { ipcMain, type BrowserWindow } from "electron";
import { showQuestionForEdit } from "./float";
import { assertTrustedRenderer } from "../services/trustedRenderer";

const MAX_EDIT_TEXT_CHARS = 50_000;

function sendRequestError(
  sender: Electron.WebContents,
  message: string,
): void {
  try {
    if (!sender.isDestroyed()) sender.send("ai-request-error", message);
  } catch {
    // 发送目标窗口可能已经销毁，错误提示通道本身失败时直接忽略。
  }
}
/**
 * 新搜题流程（两步）：
 * 1. OCR 完成 → 'ai-solve' → 悬浮窗显示可编辑文字 → 等用户确认
 * 2. 用户编辑后点"搜题" → 'float-confirm' → 主进程调 AI → 流式推送答案
 */
export function regAI(getMainWindow: () => BrowserWindow | null): void {
  // Step 1：OCR 提取文字完成，展示可编辑文字给用户
  ipcMain.on("ai-solve", async (event, text: string) => {
    try {
      assertTrustedRenderer(event, getMainWindow(), "ai-solve");
      if (typeof text !== "string" || !text.trim()) return;
      if (text.trim().length > MAX_EDIT_TEXT_CHARS) {
        sendRequestError(
          event.sender,
          `识别文字过长（最多 ${MAX_EDIT_TEXT_CHARS.toLocaleString()} 字），请缩小选区后重试`,
        );
        return;
      }
      await showQuestionForEdit(text, undefined);
    } catch (error) {
      // ipcMain.on does not propagate an async listener's rejection to the
      // renderer. Keep malformed/late IPC from becoming an unhandled
      // rejection in the main process.
      console.error(
        "[AI] 显示待确认题目失败:",
        error instanceof Error ? error.message : String(error),
      );
      const message = error instanceof Error ? error.message : String(error);
      sendRequestError(
        event.sender,
        message.length > 2_000 ? `${message.slice(0, 2_000)}…` : message,
      );
    }
  });
}

