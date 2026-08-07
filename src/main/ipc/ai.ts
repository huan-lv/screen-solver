import { ipcMain } from "electron";
import { showQuestionForEdit } from "./float";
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

