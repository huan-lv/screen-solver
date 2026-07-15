import { ipcMain, desktopCapturer, screen, BrowserWindow } from "electron";
import { closeOverlayWindow } from "../windows/overlayWindow";
import { recognize } from "../services/ocr/ocrRouter";

export function regCapture(): void {
  // ===== 全屏截图 =====
  ipcMain.handle("capture-fullscreen", async () => {
    const { width, height } = screen.getPrimaryDisplay().size;
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width, height },
    });
    return sources[0].thumbnail.toPNG();
  });

  // ===== 区域截图（框选预览用，不关闭蒙层） =====
  ipcMain.handle(
    "capture-region",
    async (_event, bounds: { x: number; y: number; w: number; h: number }) => {
      const { width, height } = screen.getPrimaryDisplay().size;
      const sources = await desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: { width, height },
      });
      const cropped = sources[0].thumbnail.crop({
        x: bounds.x,
        y: bounds.y,
        width: bounds.w,
        height: bounds.h,
      });
      return cropped.toPNG();
    },
  );

  // ===== 框选确认 → 截图 + OCR + 通知主窗口 =====
  ipcMain.handle(
    "capture-confirm-selection",
    async (_event, bounds: { x: number; y: number; w: number; h: number }) => {
      // 先关蒙层再截图：半透明遮罩（rgba(0,0,0,0.5)）会压低对比度导致 OCR 准确率暴跌
      closeOverlayWindow();
      // 等待窗口从屏幕上消失再截图
      await new Promise((r) => setTimeout(r, 200));
      const primaryDisplay = screen.getPrimaryDisplay();
      const { width, height } = primaryDisplay.size;

      const sources = await desktopCapturer.getSources({
        types: ["screen"],
        // thumbnailSize 指定最大尺寸，实际返回的缩略图可能被系统缩放
        thumbnailSize: { width, height },
      });
      //通过得到的bounds在原始的souces图片上进行截图
      const cropped = sources[0].thumbnail.crop({
        x: bounds.x,
        y: bounds.y,
        width: bounds.w,
        height: bounds.h,
      });

      // → OCR 识别文字
      const base64 = cropped.toPNG().toString("base64");
      const result = await recognize(base64);
      console.log("[OCR] result:", result.text);

      // → 将 OCR 识别结果推送给主窗口，由 HistoryView 触发 AI 请求
      if (result.text.trim()) {
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) {
            win.webContents.send("ocr-result", {
              text: result.text,
              imageBuffer: cropped.toPNG(),
            });
          }
        }
      }

      return { imageBuffer: cropped.toPNG(), text: result.text };
    },
  );

  // ===== 框选取消 =====
  ipcMain.handle("capture-cancel-selection", () => {
    closeOverlayWindow();
  });
}
