import { ipcMain, desktopCapturer, screen } from "electron";
import { closeOverlayWindow, getOverlayDisplay } from "../windows/overlayWindow";
import { recognize } from "../services/ocr/ocrRouter";
import { showQuestionForEdit } from "./ai";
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
      //当前鼠标所在屏幕
      const display = getOverlayDisplay() ?? screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      closeOverlayWindow();
      await new Promise((r) => setTimeout(r, 300));
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: {
          width: Math.round(display.bounds.width * display.scaleFactor),
          height: Math.round(display.bounds.height * display.scaleFactor),
        }
      })
      //根据display来匹配屏幕源
      const source = sources.find((item) => item.display_id === String(display.id)) ?? sources[0];
      //
      const imageSize = source.thumbnail.getSize();
      //scaleX / scaleY：SelectionMask 给的是窗口内 CSS 坐标。desktopCapturer 返回的是截图图片像素。Windows 125%、150% 缩放时，这两个不一定相等 所以要按实际 thumbnail 尺寸换算。
      const scaleX = imageSize.width / display.bounds.width;
      const scaleY = imageSize.height / display.bounds.height;

      const cropX = Math.round(bounds.x * scaleX);
      const cropY = Math.round(bounds.y * scaleY);
      const cropW = Math.round(bounds.w * scaleX);
      const cropH = Math.round(bounds.h * scaleY);
      // 用换算后的像素坐标裁剪。
      const cropped = source.thumbnail.crop({
        x: Math.max(0, cropX),
        y: Math.max(0, cropY),
        width: Math.max(1, Math.min(cropW, imageSize.width - cropX)),
        height: Math.max(1, Math.min(cropH, imageSize.height - cropY)),
      });
      // → OCR 识别文字
      const base64 = cropped.toPNG().toString("base64");
      const result = await recognize(base64);
      console.log("[OCR] result:", result.text);

      //OCR 识别成功-->直接调用打开对应编辑页面去确认搜索
      if (result.text.trim()) {
        await showQuestionForEdit(result.text,display);
      }

      return { imageBuffer: cropped.toPNG(), text: result.text };
    },
  );

  // ===== 框选取消 =====
  ipcMain.handle("capture-cancel-selection", () => {
    closeOverlayWindow();
  });
}
