import { ipcMain, desktopCapturer, screen, clipboard } from "electron";
import { closeOverlayWindow, getOverlayDisplay } from "../windows/overlayWindow";
import { recognize } from "../services/ocr/ocrRouter";
import { showQuestionForEdit, showExtract } from "./float";
function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
//主进程根据渲染进程传参进行截图
async function cropByBounds(bounds: {
  x: number;
  y: number;
  w: number;
  h: number;
}) {
  // 必须在 closeOverlayWindow 前拿到 display。
  // 因为 closeOverlayWindow 可能会清空 overlayDisplay。
  const display = getOverlayDisplay() ?? screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  // 关闭蒙层，避免截图时把选区边框和工具条一起截进去。
  closeOverlayWindow();
  // 给系统一点时间完成窗口隐藏/关闭，否则偶发会截到 overlay。
  await new Promise((resolve) => setTimeout(resolve, 300));
  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: {
      width: Math.round(display.bounds.width * display.scaleFactor),
      height: Math.round(display.bounds.height * display.scaleFactor),
    },
  });

  const source = sources.find((item) => item.display_id === String(display.id)) ?? sources[0];
  if (!source) {
    throw new Error("没有找到可用的屏幕截图源");
  }
  const imageSize = source.thumbnail.getSize();
  // SelectionMask 给的是 overlay 窗口内 CSS 坐标；
  // desktopCapturer 返回的是截图图片像素。
  // Windows 缩放下二者不一定一致，所以用实际 thumbnail 尺寸换算。
  const scaleX = imageSize.width / display.bounds.width;
  const scaleY = imageSize.height / display.bounds.height;

  const cropX = Math.round(bounds.x * scaleX);
  const cropY = Math.round(bounds.y * scaleY);
  const cropW = Math.round(bounds.w * scaleX);
  const cropH = Math.round(bounds.h * scaleY);

  const x = Math.max(0, Math.min(cropX, imageSize.width - 1));
  const y = Math.max(0, Math.min(cropY, imageSize.height - 1));
  const width = Math.max(1, Math.min(cropW, imageSize.width - x));
  const height = Math.max(1, Math.min(cropH, imageSize.height - y));
  //进行截图
  const cropped = source.thumbnail.crop({
    x,
    y,
    width,
    height,
  });

  return { cropped, display };
}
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
  ipcMain.handle("capture-region", async (_event, bounds: { x: number; y: number; w: number; h: number }) => {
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
      const { cropped, display } = await cropByBounds(bounds)
      // → OCR 识别文字
      const base64 = cropped.toPNG().toString("base64");
      const imageBuffer = cropped.toPNG();
      const result: { text: string; error?: string } = await recognize(base64).catch((err) => {
        const message = getErrorMessage(err);
        console.error("[OCR] 全部识别失败:", message);
        return { text: "", error: message };
      });
      console.log("[OCR] result:", result.text);
      // 传图片
      const imagebase64 = imageBuffer.toString("base64");
      const imageDataUrl = `data:image/png;base64,${imagebase64}`
      //OCR 识别成功-->直接调用打开对应编辑页面去确认搜索
      await showQuestionForEdit(result.text, display, imageDataUrl);
    },
  );

  // ===== 框选取消 =====
  ipcMain.handle("capture-cancel-selection", () => {
    closeOverlayWindow();
  });
  //渲染传参 主进程根据参数进行截图 返回截图给渲染
  ipcMain.handle("copy-selection", async (_e, bounds: { x: number, y: number, w: number, h: number }) => {
    const { cropped } = await cropByBounds(bounds);
    clipboard.writeImage(cropped);
    return;
  })
  //提字 展示
  ipcMain.handle("extract-selection", async (_e, bounds: { x: number, y: number, w: number, h: number }) => {
    const { cropped, display } = await cropByBounds(bounds)
    // → OCR 识别文字
    const base64 = cropped.toPNG().toString("base64");
    const result: { text: string; error?: string } = await recognize(base64).catch((err) => {
      const message = getErrorMessage(err);
      console.error("[OCR] 全部识别失败:", message);
      return { text: "", error: message };
    });
    console.log(result.text);
    await showExtract(result.text, display);
  })
}
