import { ipcMain, desktopCapturer, screen, clipboard, dialog, nativeImage } from "electron";
import sharp, { type OverlayOptions } from "sharp";
// 把PNG Buffer 写入本地文件 dialog 弹出保存窗口
import { writeFile } from "node:fs/promises";
import { closeOverlayWindow, getOverlayBounds } from "../windows/overlayWindow";
import { recognize } from "../services/ocr/ocrRouter";
import { showQuestionForEdit, showExtract } from "./float";

type SelectionBounds = {
  x: number;
  y: number;
  w: number;
  h: number;
};

type Rect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// 
/**
 * OCR providers return a text fragment for each detected block. For the
 * copy-oriented extract flow, those boundaries are not paragraph breaks.
 * Only whitespace is normalized; all recognized characters, including
 * punctuation, are kept unchanged.
 */
function formatExtractedText(text: string): string {
  return text
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ");
}

function intersectRect(a: Rect, b: Rect): Rect | null {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);

  if (x2 <= x1 || y2 <= y1) return null;

  return {
    x: x1,
    y: y1,
    width: x2 - x1,
    height: y2 - y1,
  };
}
//主进程根据渲染进程传参进行截图
//对于多屏的情况 就是各自计算进行拼接（？？？）
async function captureByBounds(bounds: SelectionBounds): Promise<{
  imageBuffer: Buffer;
  display: Electron.Display;
}> {
  const overlayBounds = getOverlayBounds();

  if (!overlayBounds) {
    throw new Error("overlayBounds 不存在，无法计算跨屏选区");
  }

  const globalRect: Rect = {
    x: overlayBounds.x + bounds.x,
    y: overlayBounds.y + bounds.y,
    width: bounds.w,
    height: bounds.h,
  };

  const displays = screen.getAllDisplays();
  const targetDisplay = screen.getDisplayNearestPoint({
    x: Math.round(globalRect.x + globalRect.width / 2),
    y: Math.round(globalRect.y + globalRect.height / 2),
  });

  closeOverlayWindow();

  await new Promise((resolve) => setTimeout(resolve, 300));

  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: {
      width: Math.max(
        ...displays.map((display) =>
          Math.round(display.bounds.width * display.scaleFactor),
        ),
      ),
      height: Math.max(
        ...displays.map((display) =>
          Math.round(display.bounds.height * display.scaleFactor),
        ),
      ),
    },
  });

  const composites: OverlayOptions[] = [];

  for (const display of displays) {
    const intersection = intersectRect(globalRect, display.bounds);

    if (!intersection) continue;

    const source = sources.find(
      (item) => item.display_id === String(display.id),
    );

    if (!source) continue;

    const image = source.thumbnail;
    const imageSize = image.getSize();

    const scaleX = imageSize.width / display.bounds.width;
    const scaleY = imageSize.height / display.bounds.height;

    const cropX = Math.round((intersection.x - display.bounds.x) * scaleX);
    const cropY = Math.round((intersection.y - display.bounds.y) * scaleY);
    const cropW = Math.round(intersection.width * scaleX);
    const cropH = Math.round(intersection.height * scaleY);

    const cropped = image.crop({
      x: Math.max(0, Math.min(cropX, imageSize.width - 1)),
      y: Math.max(0, Math.min(cropY, imageSize.height - 1)),
      width: Math.max(1, Math.min(cropW, imageSize.width - cropX)),
      height: Math.max(1, Math.min(cropH, imageSize.height - cropY)),
    });

    const input = await sharp(cropped.toPNG())
      .resize({
        width: Math.round(intersection.width),
        height: Math.round(intersection.height),
        fit: "fill",
      })
      .png()
      .toBuffer();

    composites.push({
      input,
      left: Math.round(intersection.x - globalRect.x),
      top: Math.round(intersection.y - globalRect.y),
    });
  }

  if (composites.length === 0) {
    throw new Error("选区没有命中任何显示器");
  }

  const imageBuffer = await sharp({
    create: {
      width: Math.max(1, Math.round(globalRect.width)),
      height: Math.max(1, Math.round(globalRect.height)),
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 0 },
    },
  })
    .composite(composites)
    .png()
    .toBuffer();

  return {
    imageBuffer,
    display: targetDisplay,
  };
}

export function regCapture(): void {
  // ===== 框选确认 → 截图 + OCR + 通知主窗口 =====
  ipcMain.handle(
    "confirm-selection",
    async (_event, bounds: { x: number; y: number; w: number; h: number }) => {
      const { imageBuffer, display } = await captureByBounds(bounds)
      // → OCR 识别文字
      const base64 = imageBuffer.toString("base64");
      const result: { text: string; error?: string } = await recognize(base64).catch((err) => {
        const message = getErrorMessage(err);
        console.error("[OCR] 全部识别失败:", message);
        return { text: "", error: message };
      });
      // 传图片
      const imageDataUrl = `data:image/png;base64,${base64}`
      //OCR 识别成功-->直接调用打开对应编辑页面去确认搜索
      await showQuestionForEdit(result.text, display, imageDataUrl);
    },
  );

  // ===== 框选取消 =====
  ipcMain.handle("cancel-selection", () => {
    closeOverlayWindow();
  });
  //复制图片
  //渲染传参 主进程根据参数进行截图 返回截图给渲染
  ipcMain.handle("copy-selection", async (_e, bounds: { x: number, y: number, w: number, h: number }) => {
    const { imageBuffer } = await captureByBounds(bounds);
    clipboard.writeImage(nativeImage.createFromBuffer(imageBuffer));
    return;
  })
  //提字 展示
  ipcMain.handle("extract-selection", async (_e, bounds: { x: number, y: number, w: number, h: number }) => {
    const { imageBuffer, display } = await captureByBounds(bounds)
    // → OCR 识别文字
    const base64 = imageBuffer.toString("base64");
    const result: { text: string; error?: string } = await recognize(base64).catch((err) => {
      const message = getErrorMessage(err);
      console.error("[OCR] 全部识别失败:", message);
      return { text: "", error: message };
    });
    await showExtract(formatExtractedText(result.text), display);
  })
  //保存图片
  ipcMain.handle('save-selection', async (_e, bounds: { x: number, y: number, w: number, h: number }) => {
    const { imageBuffer } = await captureByBounds(bounds);
    const result = await dialog.showSaveDialog({
      title: "保存截图",
      defaultPath: `screen-solver-${Date.now()}.png`,
      filters: [
        {
          name: "PNG 图片",
          extensions: ["png"]
        }
      ]
    });
    if (result.canceled || !result.filePath) {
      return;
    }

    await writeFile(result.filePath, imageBuffer);
  })
}
