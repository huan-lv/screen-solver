import {
  ipcMain,
  desktopCapturer,
  screen,
  clipboard,
  dialog,
  nativeImage,
  BrowserWindow,
  type IpcMainInvokeEvent,
} from "electron";
import sharp, { type OverlayOptions } from "sharp";
// 把PNG Buffer 写入本地文件 dialog 弹出保存窗口
import { writeFile } from "node:fs/promises";
import {
  closeOverlayWindow,
  getOverlayBounds,
  getClosingOverlayWindow,
  getOverlayWindow,
} from "../windows/overlayWindow";
import { recognize } from "../services/ocr/ocrRouter";
import { formatExtractedText } from "../services/ocr/extractText";
import type { OcrResult } from "../services/ocr/types";
import { showQuestionForEdit, showExtract } from "./float";
import { getFloatWindow } from "../windows/floatWindow";
import { assertTrustedRenderer } from "../services/trustedRenderer";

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
  const message = err instanceof Error ? err.message : String(err);
  return message.length > 2_000 ? `${message.slice(0, 2_000)}…` : message;
}

/** 将异常转换为适合日志和界面展示的短文本，避免传递超长错误响应。 */

/** 防止同一蒙层上的多个按钮同时触发截图、OCR 和文件写入。 */
let captureBusy = false;
let captureHandlersRegistered = false;
const MAX_CAPTURE_PIXELS = 40_000_000;
// Base64 会把 PNG 体积扩大到约 4/3。原始 Buffer 留出余量，确保后续 JSON/IPC
// 请求不会超过 OCR 服务设置的 50 MB 输入上限。
const MAX_CAPTURE_BYTES = 36_000_000;
const OCR_PROGRESS_DELAY_MS = 600;
// 冷启动本地模型可能需要 1~3 分钟。第一阶段提示只说“正在识别”，长时间
// 没有结果用户会以为卡死，因此 15 秒后追加一条明确的阶段提示。
const OCR_MODEL_LOADING_DELAY_MS = 15_000;

/** 查找主界面窗口，用于展示 OCR 进度或失败提示。 */
function getMainUiWindow(): BrowserWindow | undefined {
  const overlay = getOverlayWindow();
  return BrowserWindow.getAllWindows().find(
    (win) => {
      if (win.isDestroyed() || win === overlay || win === getFloatWindow()) {
        return false;
      }
      // closeOverlayWindow() 会先清空模块引用，Electron 的 closed 事件随后才到。
      // 这里不能把这个隐藏且正在关闭的蒙层误判成主界面。
      const route = win.webContents.getURL();
      return !route.includes("#/overlay") && !route.includes("#/float");
    },
  );
}

/** 只在主窗口当前可见时显示 OCR 进度，不因托盘后台任务强行唤醒窗口。 */
function showCaptureProgress(): void {
  const target = getMainUiWindow();
  if (!target || target.isDestroyed()) return;
  try {
    // OCR 可能由托盘直接启动，此时主窗口本来就是隐藏的。不要为了短暂的
    // 进度提示意外唤醒并聚焦主窗口，最终悬浮窗结果或失败提示才是可见反馈。
    if (!target.isVisible()) return;
    target.webContents.send("capture-progress", "正在识别文字，请稍候…");
  } catch (error) {
    console.warn(
      "[Capture] 无法显示 OCR 进度:",
      error instanceof Error ? error.message : String(error),
    );
  }
}

/** 调用 OCR，并在识别耗时较长时向主窗口发送分阶段进度提示。 */
async function recognizeWithProgress(imageBase64: string): Promise<OcrResult> {
  const progressTimer = setTimeout(showCaptureProgress, OCR_PROGRESS_DELAY_MS);
  const modelTimer = setTimeout(() => {
    const target = getMainUiWindow();
    if (!target || target.isDestroyed() || !target.isVisible()) return;
    try {
      target.webContents.send(
        "capture-progress",
        "正在加载本地 OCR 模型，首次识别请耐心等待…",
      );
    } catch {
      // 窗口在提示间隙关闭时直接忽略，不影响识别流程本身。
    }
  }, OCR_MODEL_LOADING_DELAY_MS);
  try {
    return await recognize(imageBase64);
  } finally {
    clearTimeout(progressTimer);
    clearTimeout(modelTimer);
  }
}

function showCaptureError(operation: string, err: unknown): void {
  const message = getErrorMessage(err);
  console.error(`[Capture] ${operation}失败:`, message);

  const target = getMainUiWindow();
  if (target && !target.isDestroyed()) {
    try {
    target.webContents.send("capture-error", operation, message);
      // 截图失败时主窗口通常在托盘后台；恢复它，给用户一条可见的恢复路径。
    target.show();
    target.focus();
    } catch (sendError) {
      console.warn(
        "[Capture] 无法向主窗口报告截图失败:",
        sendError instanceof Error ? sendError.message : String(sendError),
      );
    }
  }
}

/** 串行执行截图任务，避免重复点击造成多次抓屏、OCR 和写文件。 */
async function withCaptureLock<T>(task: () => Promise<T>): Promise<T> {
  if (captureBusy) {
    throw new Error("截图任务正在处理中，请稍候");
  }

  captureBusy = true;
  try {
    return await task();
  } finally {
    captureBusy = false;
  }
}

/** 只接受当前 overlay 窗口发出的截图 IPC，避免其他 renderer 伪造坐标。 */
function assertOverlaySender(event: IpcMainInvokeEvent): void {
  const overlay = getOverlayWindow();
  assertTrustedRenderer(event, overlay, "capture");
}

/**
 * 校验渲染层传来的局部选区。
 *
 * 渲染层的 x/y 是相对于 overlay 左上角的坐标，主进程后续会把它们加上
 * 虚拟桌面起点。这里先检查有限数值、正尺寸、范围和像素预算，阻断异常
 * IPC 参数触发的越界裁剪或超大内存分配。
 */
function validateSelectionBounds(
  bounds: SelectionBounds,
  overlayBounds: Electron.Rectangle,
): void {
  if (
    !bounds ||
    typeof bounds !== "object" ||
    !overlayBounds ||
    !Number.isFinite(overlayBounds.width) ||
    !Number.isFinite(overlayBounds.height) ||
    overlayBounds.width <= 0 ||
    overlayBounds.height <= 0
  ) {
    throw new Error("截图选区参数无效");
  }
  const values = [bounds.x, bounds.y, bounds.w, bounds.h];
  if (!values.every(Number.isFinite) || bounds.w <= 0 || bounds.h <= 0) {
    throw new Error("截图选区参数无效");
  }

  const right = bounds.x + bounds.w;
  const bottom = bounds.y + bounds.h;
  if (
    !Number.isFinite(right) ||
    !Number.isFinite(bottom) ||
    bounds.x < 0 ||
    bounds.y < 0 ||
    right > overlayBounds.width ||
    bottom > overlayBounds.height
  ) {
    throw new Error("截图选区超出虚拟桌面范围");
  }

  // 限制最终 RGBA 缓冲区大小，避免异常 IPC 坐标导致巨量内存分配。
  if (bounds.w * bounds.h > MAX_CAPTURE_PIXELS) {
    throw new Error("截图选区过大，请缩小后重试");
  }
}

/**
 * 等待蒙层真正销毁后再抓屏。
 *
 * 先同步隐藏，再等待 closed 事件；1 秒超时只作为兜底，避免固定 sleep
 * 在不同机器上出现蒙层残影或无意义等待。
 */
async function closeOverlayAndWait(): Promise<void> {
  const overlay = getOverlayWindow() ?? getClosingOverlayWindow();
  if (!overlay || overlay.isDestroyed()) {
    closeOverlayWindow();
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      overlay.removeListener("closed", finish);
      resolve();
    };
    const timeout = setTimeout(finish, 1000);
    overlay.once("closed", finish);
    // 先同步隐藏透明蒙层，再等待 close 事件，避免超时兜底时把遮罩抓进截图。
    if (!overlay.isDestroyed() && overlay.isVisible()) overlay.hide();
    closeOverlayWindow();
    if (overlay.isDestroyed()) finish();
  });
}

/** 返回两个矩形的相交区域；没有交集时返回 null。 */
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

type CaptureSource = Awaited<ReturnType<typeof desktopCapturer.getSources>>[number];

/** 从 desktopCapturer source 中提取显示器 id，兼容不同 Electron 平台返回格式。 */
function sourceDisplayIdentifier(source: CaptureSource): string {
  const displayId = String(source.display_id || "").trim();
  if (displayId) return displayId;

  // 某些 Electron/平台组合会把 display_id 留空，但仍在标准
  // screen:<display>:<index> source id 中保留数字显示器 id。
  const match = /^screen:([^:]+):/.exec(source.id);
  return match?.[1] || "";
}

/** 判断 source 是否带有明确的 display_id，用于决定是否允许顺序兜底匹配。 */
function hasExplicitDisplayId(source: CaptureSource): boolean {
  return Boolean(String(source.display_id || "").trim());
}

/** 按虚拟桌面位置排序，作为 source 缺少 id 时的兼容映射顺序。 */
function displayOrder(a: Electron.Display, b: Electron.Display): number {
  return a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y || a.id - b.id;
}

/**
 * 把 desktopCapturer 返回的 source 映射到 Electron.Display。
 *
 * 优先使用 display_id；只有剩余显示器和 source 都没有明确 id 时，才按稳定
 * 的坐标顺序配对，避免把一块屏幕的像素裁到另一块屏幕上。
 */
function mapCaptureSources(
  displays: Electron.Display[],
  sources: CaptureSource[],
): Map<number, CaptureSource> {
  const result = new Map<number, CaptureSource>();
  const used = new Set<CaptureSource>();

  for (const display of displays) {
    const source = sources.find(
      (candidate) =>
        !used.has(candidate) &&
        sourceDisplayIdentifier(candidate) === String(display.id),
    );
    if (source) {
      result.set(display.id, source);
      used.add(source);
    }
  }

  const remainingDisplays = displays.filter(
    (display) => !result.has(display.id),
  );
  const remainingSources = sources.filter((source) => !used.has(source));

  if (remainingDisplays.length === 1 && remainingSources.length === 1) {
    result.set(remainingDisplays[0].id, remainingSources[0]);
    return result;
  }

  // 所有标识都不可用时，受支持的平台通常按稳定屏幕顺序返回 source。
  // 此时把该顺序与 Electron 的确定性 bounds 顺序配对，作为最后兜底。
  if (
    remainingDisplays.length > 1 &&
    remainingDisplays.length === remainingSources.length &&
    remainingSources.every((source) => !hasExplicitDisplayId(source))
  ) {
    const orderedDisplays = [...remainingDisplays].sort(displayOrder);
    orderedDisplays.forEach((display, index) => {
      result.set(display.id, remainingSources[index]);
    });
  }

  return result;
}
/**
 * 根据渲染层传入的局部选区完成真实截图。
 *
 * 核心步骤是“局部坐标 -> 虚拟桌面全局坐标 -> 各屏幕相交区域 -> source
 * 像素坐标 -> Sharp 拼接”。Canvas 只负责交互，桌面像素由 desktopCapturer
 * 提供；跨屏选区必须分别裁剪每个 source，不能把虚拟桌面当成一张连续图片。
 */
async function captureByBounds(bounds: SelectionBounds): Promise<{
  imageBuffer: Buffer;
  display: Electron.Display;
}> {
  const overlayBounds = getOverlayBounds();

  if (!overlayBounds) {
    throw new Error("overlayBounds 不存在，无法计算跨屏选区");
  }

  validateSelectionBounds(bounds, overlayBounds);

  const globalRect: Rect = {
    x: overlayBounds.x + bounds.x,
    y: overlayBounds.y + bounds.y,
    width: bounds.w,
    height: bounds.h,
  };

  const displays = screen.getAllDisplays();
  if (displays.length === 0) {
    throw new Error("未检测到可用显示器");
  }
  const targetDisplay = screen.getDisplayNearestPoint({
    x: Math.round(globalRect.x + globalRect.width / 2),
    y: Math.round(globalRect.y + globalRect.height / 2),
  });

  await closeOverlayAndWait();

  // desktopCapturer 对所有 source 使用同一个 thumbnailSize。按最大物理屏幕
  // 计算统一像素预算，避免多屏组合时把每个 8K 屏都展开成巨型位图。
  const largestDisplay = displays.reduce((largest, display) => {
    const area = display.bounds.width * display.bounds.height;
    const largestArea = largest.bounds.width * largest.bounds.height;
    return area > largestArea ? display : largest;
  });
  const displayScale =
    Number.isFinite(largestDisplay.scaleFactor) &&
    largestDisplay.scaleFactor > 0
      ? largestDisplay.scaleFactor
      : 1;
  const physicalWidth = Math.max(
    1,
    Math.round(largestDisplay.bounds.width * displayScale),
  );
  const physicalHeight = Math.max(
    1,
    Math.round(largestDisplay.bounds.height * displayScale),
  );
  const thumbnailScale = Math.min(
    1,
    4096 / physicalWidth,
    4096 / physicalHeight,
    Math.sqrt(16_000_000 / (physicalWidth * physicalHeight)),
  );

  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: {
      width: Math.max(1, Math.round(physicalWidth * thumbnailScale)),
      height: Math.max(1, Math.round(physicalHeight * thumbnailScale)),
    },
  });

  const sourceByDisplay = mapCaptureSources(displays, sources);
  const crops: Array<{
    intersection: Rect;
    input: Buffer | null;
    scaleX: number;
    scaleY: number;
  }> = [];
  let intersectingDisplayCount = 0;
  // 选区跨两块屏幕时会得到两个交集。每个交集都根据该屏 source 的实际
  // 图片尺寸计算 scaleX/scaleY，再裁剪并按相对位置交给 sharp.composite()
  // 拼成最终图片。
  for (const display of displays) {
    const intersection = intersectRect(globalRect, display.bounds);

    if (!intersection) continue;
    intersectingDisplayCount += 1;

    const source = sourceByDisplay.get(display.id);

    if (!source) {
      throw new Error(`无法获取显示器 ${display.id} 的截图源`);
    }

    const image = source.thumbnail;
    const imageSize = image.getSize();

    if (imageSize.width <= 0 || imageSize.height <= 0) {
      throw new Error(`显示器 ${display.id} 返回了空截图`);
    }

    const scaleX = imageSize.width / display.bounds.width;
    const scaleY = imageSize.height / display.bounds.height;

    const cropX = Math.round((intersection.x - display.bounds.x) * scaleX);
    const cropY = Math.round((intersection.y - display.bounds.y) * scaleY);
    const cropW = Math.round(intersection.width * scaleX);
    const cropH = Math.round(intersection.height * scaleY);

    const safeCropX = Math.max(0, Math.min(cropX, imageSize.width - 1));
    const safeCropY = Math.max(0, Math.min(cropY, imageSize.height - 1));
    const safeCropW = Math.max(
      1,
      Math.min(cropW, imageSize.width - safeCropX),
    );
    const safeCropH = Math.max(
      1,
      Math.min(cropH, imageSize.height - safeCropY),
    );

    const cropped = image.crop({
      x: safeCropX,
      y: safeCropY,
      width: safeCropW,
      height: safeCropH,
    });

    crops.push({
      intersection,
      input: cropped.toPNG(),
      scaleX,
      scaleY,
    });
  }

  if (crops.length === 0 || crops.length !== intersectingDisplayCount) {
    throw new Error("选区没有命中任何显示器");
  }

  // 优先保留 desktopCapturer 实际提供的物理像素，不要一律缩回 DIP 尺寸，
  // 否则高 DPI 屏幕上的文字会变糊。最终画布仍使用与输入校验相同的像素预算。
  // 不强行设置最小缩放比例：超大虚拟桌面可能已经被 source 下采样，
  // 再人为抬高比例会绕过预算并分配出意外巨大的合成图。
  const sourceScale = Math.min(
    ...crops.map((crop) => Math.min(crop.scaleX, crop.scaleY)),
  );
  const budgetScale = Math.sqrt(
    MAX_CAPTURE_PIXELS / (globalRect.width * globalRect.height),
  );
  const outputScale = Math.min(sourceScale, budgetScale);
  // 最终 backing 尺寸向下取整。两个方向都四舍五入时，即使 outputScale 按
  // 精确平方根计算，也可能因取整略微超过像素预算。
  const outputWidth = Math.max(1, Math.floor(globalRect.width * outputScale));
  const outputHeight = Math.max(1, Math.floor(globalRect.height * outputScale));
  const composites: OverlayOptions[] = [];
  for (const crop of crops) {
    // Sharp 接管当前裁剪数据后立即释放引用。多屏选区如果同时保留所有裁剪
    // PNG 和 resize 后的 composite buffer，会不必要地把峰值内存翻倍。
    const cropInput = crop.input;
    crop.input = null;
    if (!cropInput) throw new Error("截图裁剪数据已失效");
    const input = await sharp(cropInput)
      .resize({
        width: Math.max(1, Math.round(crop.intersection.width * outputScale)),
        height: Math.max(1, Math.round(crop.intersection.height * outputScale)),
        fit: "fill",
      })
      .png()
      .toBuffer();
    composites.push({
      input,
      left: Math.round(
        (crop.intersection.x - globalRect.x) * outputScale,
      ),
      top: Math.round(
        (crop.intersection.y - globalRect.y) * outputScale,
      ),
    });
  }

  const imageBuffer = await sharp({
    create: {
      width: outputWidth,
      height: outputHeight,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 0 },
    },
  })
    .composite(composites)
    .png()
    .toBuffer();

  if (imageBuffer.length > MAX_CAPTURE_BYTES) {
    throw new Error("截图文件过大，请缩小选区后重试");
  }

  return {
    imageBuffer,
    display: targetDisplay,
  };
}

/**
 * 将截图 PNG 转成 OCR 请求需要的 Base64，并立即释放大 Buffer 引用。
 * 只做 OCR 的流程在编码后不再需要 PNG，保留它直到模型返回会增加主进程
 * 内存峰值。
 */
function encodeCaptureForOcr(capture: {
  imageBuffer: Buffer;
}): string {
  const imageBuffer = capture.imageBuffer;
  capture.imageBuffer = Buffer.alloc(0);
  return imageBuffer.toString("base64");
}

/** 将截图转成 OcrResult，并把 OCR 所需的大字符串限制在请求作用域内。 */
async function recognizeCapture(capture: {
  imageBuffer: Buffer;
}): Promise<OcrResult> {
  // 让较大的 Base64 字符串只存在于 OCR 请求作用域中。识别完成后即可回收，
  // 再创建悬浮窗，降低同时占用的内存。
  return recognizeWithProgress(encodeCaptureForOcr(capture));
}

/** 注册截图相关 IPC；通过幂等标记避免 app 生命周期重复注册 handler。 */
export function regCapture(): void {
  if (captureHandlersRegistered) return;
  captureHandlersRegistered = true;

  // ===== 框选确认 -> 截图 + OCR + 通知悬浮窗 =====
  ipcMain.handle(
    "confirm-selection",
    async (event, bounds: { x: number; y: number; w: number; h: number }) => {
      assertOverlaySender(event);
      try {
        return await withCaptureLock(async () => {
          const capture = await captureByBounds(bounds);
          const { display } = capture;
          const result = await recognizeCapture(capture);
          if (!result.text.trim()) {
            throw new Error("未识别到文字，请扩大选区或重试");
          }
          // FloatView 当前不显示原始截图，因此不要为了传给 renderer 后再丢弃，
          // 把可能数 MB 的 PNG 再复制进第二条 IPC 消息。
          await showQuestionForEdit(result.text, display);
        });
      } catch (err) {
        showCaptureError("搜题", err);
        throw err;
      }
    },
  );

  // ===== 框选取消 =====
  ipcMain.handle("cancel-selection", (event) => {
    assertOverlaySender(event);
    closeOverlayWindow();
  });
  // ===== 复制图片 =====
  // 渲染层只传选区，主进程完成截图后写入系统剪贴板。
  ipcMain.handle("copy-selection", async (event, bounds: SelectionBounds) => {
    assertOverlaySender(event);
    try {
      return await withCaptureLock(async () => {
        const { imageBuffer } = await captureByBounds(bounds);
        const image = nativeImage.createFromBuffer(imageBuffer);
        if (image.isEmpty()) throw new Error("截图数据为空");
        clipboard.writeImage(image);
      });
    } catch (err) {
      showCaptureError("复制截图", err);
      throw err;
    }
  });
  // ===== 提取文字并展示 =====
  ipcMain.handle("extract-selection", async (event, bounds: SelectionBounds) => {
    assertOverlaySender(event);
    try {
      return await withCaptureLock(async () => {
        const capture = await captureByBounds(bounds);
        const { display } = capture;
        const result = await recognizeCapture(capture);
        const text = formatExtractedText(result.blocks, result.text);
        if (!text) throw new Error("未识别到文字，请扩大选区或重试");
        await showExtract(text, display);
      });
    } catch (err) {
      showCaptureError("提取文字", err);
      throw err;
    }
  });
  // ===== 保存图片 =====
  ipcMain.handle("save-selection", async (event, bounds: SelectionBounds) => {
    assertOverlaySender(event);
    try {
      return await withCaptureLock(async () => {
        const { imageBuffer } = await captureByBounds(bounds);
        const result = await dialog.showSaveDialog({
          title: "保存截图",
          defaultPath: `screen-solver-${Date.now()}.png`,
          filters: [{ name: "PNG 图片", extensions: ["png"] }],
        });
        if (result.canceled || !result.filePath) return;
        await writeFile(result.filePath, imageBuffer);
      });
    } catch (err) {
      showCaptureError("保存截图", err);
      throw err;
    }
  })
}
