<!--
  全屏框选蒙层组件。

  Canvas 只负责绘制交互界面，不读取桌面像素。主进程会在用户确认后关闭
  蒙层，再通过 desktopCapturer 获取真实屏幕截图。

  每次状态变化都重新绘制：
    1. 全屏半透明遮罩；
    2. 使用 destination-out 挖空选区，让桌面内容透出来；
    3. 绘制选区边框、尺寸文字和八个拖拽控制点。
-->
<template>
  <div class="selection-root">
    <canvas ref="canvasRef" class="selection-canvas" @pointerdown="onPointerDown" @pointermove="onPointerMove"
      @pointerup="onPointerUp" @pointercancel="onPointerCancel" />
    <div v-if="toolbarVisible && rect" class="selection-toolbar" :style="toolbarStyle" @mousedown.stop @click.stop>
      <button title="搜题" @click="handleConfirm">
        <Search :size="16" />
      </button>
      <button title="提取文字" @click="handleOcr">
        <FileText :size="16" />
      </button>
      <button title="复制图片" @click="handleCopy">
        <Copy :size="16" />
      </button>
      <button title="保存图片" @click="handleSave">
        <Save :size="16" />
      </button>
      <button title="取消" @click="handleCancel">
        <X :size="16" />
      </button>
    </div>
  </div>

</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed } from "vue";
import { Search, FileText, Copy, Save, X } from "lucide-vue-next";
// 状态机：未开始、创建选区、选区完成、整体移动、拖动边缘调整大小。
type Mode = "idle" | "drawing" | "selected" | "moving" | "resizing";
// 八个控制点的方向，用于决定哪些边随指针位移改变。
type Handle = "nw" | "n" | "ne" | "e" | "w" | "s" | "se" | "sw"
// 选区始终用左上角坐标加正数宽高表示，便于主进程做范围校验。
type Rect = { x: number, y: number, w: number, h: number };

const emit = defineEmits<{
  // 搜题功能
  selected: [Rect];
  //复制功能
  copy: [Rect];
  //保存
  save: [Rect];
  //取消
  cancel: [];
  extract: [Rect];
  lock: [Rect];
}>();

// 当前选区和交互状态。
const rect = ref<Rect | null>(null);
let mode: Mode = "idle";
let activeHandle: Handle | null = null;
let startMouse = { x: 0, y: 0 };
let startRect: Rect | null = null;

// 控制点绘制尺寸和命中范围分开设置：命中区域略大于视觉方块，便于用户操作。
const HANDLE_SIZE = 8;
const HANDLE_HIT_SIZE = 12;
const EDGE_HIT_SIZE = 8;

/** 根据选区位置计算工具条位置，并把它限制在当前 overlay 可视范围内。 */
const toolbarStyle = computed(() => {
  if (!rect.value) return {};
  const width = 184;
  const height = 36;
  const gap = 8;

  let left = rect.value.x + rect.value.w - width;
  let top = rect.value.y + rect.value.h + gap;

  left = Math.min(Math.max(left, 8), window.innerWidth - width - 8);
  if (top + height > window.innerHeight) {
    top = rect.value.y - height - gap;
  }

  top = Math.min(Math.max(top, 8), window.innerHeight - height - 8);

  return {
    left: `${left}px`,
    top: `${top}px`
  }
})
// 工具条只在一次拖拽完成后显示；绘制、移动和缩放期间必须隐藏，避免遮挡指针。
const toolbarVisible = ref(false);

const canvasRef = ref<HTMLCanvasElement | null>(null);
let ctx: CanvasRenderingContext2D | null = null;
let drawFrame: number | null = null;
let activePointerId: number | null = null;
let canvasDpr = 1;
// 虚拟桌面可能横跨多块 4K/8K 屏幕。限制 Canvas backing store 的像素总量，
// 避免 width × height × DPR² 无界增长；CSS 坐标和传给主进程的选区坐标不变。
const MAX_CANVAS_BACKING_PIXELS = 16_000_000;

// =========================== 几何和绘制辅助函数 ===========================

/**
 * 将任意方向拖拽标准化为左上角坐标和正宽高。
 *
 * 用户可以从右下向左上拖动，不能假设起点永远小于终点。统一格式后，
 * 绘制、移动、缩放和 IPC 校验都只处理一种矩形表示。
 */
function normalizeRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): { x: number; y: number; w: number; h: number } {
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    w: Math.abs(x2 - x1),
    h: Math.abs(y2 - y1),
  };
}
/**
 * 根据当前选区状态重绘整个蒙层。
 *
 * Canvas 不会像 Vue DOM 一样自动响应数据变化，因此 pointermove 只更新
 * rect 后还必须调用 scheduleDraw()，把绘制合并到下一帧。
 */
function drawMask(): void {
  if (!ctx) return;

  const w = window.innerWidth;
  const h = window.innerHeight;

  ctx.clearRect(0, 0, w, h);

  // 第 1 层：全屏半透明遮罩。
  ctx.fillStyle = "rgba(0,0,0,0.4)";
  ctx.fillRect(0, 0, w, h);

  const current = rect.value;
  if (!current || current.w <= 0 || current.h <= 0) return;

  // 第 2 层：用 destination-out 清除选区，使透明窗口下的桌面内容可见。
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  ctx.fillStyle = "rgba(0,0,0,1)";
  ctx.fillRect(current.x, current.y, current.w, current.h);
  ctx.restore();

  // 第 3 层：选区边框。
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2;
  ctx.strokeRect(current.x, current.y, current.w, current.h);

  // 第 4 层：尺寸标签。
  const label = `${Math.round(current.w)} × ${Math.round(current.h)}`;
  ctx.font = "12px -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";

  const labelY =
    current.y > 30 ? current.y - 8 : current.y + current.h + 18;

  ctx.fillText(label, current.x + current.w / 2, labelY);

  // 第 5 层：八个调整大小的控制点。
  drawHandles(current);
}

/** 合并同一帧内的多个 pointermove，避免高刷新率下重复重绘整张画布。 */
function scheduleDraw(): void {
  if (drawFrame !== null) return;
  drawFrame = window.requestAnimationFrame(() => {
    drawFrame = null;
    drawMask();
  });
}

/** 绘制八个控制点；控制点只用于交互提示，不参与最终截图。 */
function drawHandles(crt: Rect): void {
  if (!ctx) return;
  const handles = getHandles(crt);
  const half = HANDLE_SIZE / 2;

  ctx.save();

  for (const point of Object.values(handles)) {
    ctx.fillStyle = "rgba(255, 255, 255, 0.98)";
    ctx.strokeStyle = "rgba(0, 0, 0, 0.72)";
    ctx.lineWidth = 1.5;

    ctx.fillRect(
      point.x - half, point.y - half, HANDLE_SIZE, HANDLE_SIZE
    )
    ctx.strokeRect(
      point.x - half,
      point.y - half,
      HANDLE_SIZE,
      HANDLE_SIZE,
    );
  }
  ctx.restore();
}

/** 取指针在当前 overlay 页面中的 CSS 坐标。 */
function getPoint(e: PointerEvent): { x: number, y: number } {
  return {
    x: e.clientX,
    y: e.clientY
  }
}
/** 判断指针是否位于选区内部。 */
function pointInRect(x: number, y: number, rect: Rect): boolean {
  return (
    x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h
  )
}
/** 计算八个控制点的中心坐标。 */
function getHandles(rect: Rect): Record<Handle, { x: number, y: number }> {
  const l = rect.x;
  const t = rect.y;
  const r = rect.x + rect.w;
  const b = rect.y + rect.h;
  const centerX = rect.x + rect.w / 2;
  const centerY = rect.y + rect.h / 2;

  return {
    nw: { x: l, y: t },
    n: { x: centerX, y: t },
    ne: { x: r, y: t },
    s: { x: centerX, y: b },
    sw: { x: l, y: b },
    se: { x: r, y: b },
    w: { x: l, y: centerY },
    e: { x: r, y: centerY }
  }
}
/**
 * 命中测试：角点优先，其次判断四条边。
 *
 * 角点区域和边区域可能重叠，因此必须先判断角点，否则拖动角落时可能被
 * 误判成只调整一条边。
 */
function hitHandle(x: number, y: number, rect: Rect): Handle | null {
  const handles = getHandles(rect);
  const corener: Handle[] = ["nw", "ne", "sw", "se"];
  const cornerHalf = HANDLE_HIT_SIZE / 2;

  for (const handle of corener) {
    const point = handles[handle];
    const hit =
      x >= point.x - cornerHalf &&
      x <= point.x + cornerHalf &&
      y >= point.y - cornerHalf &&
      y <= point.y + cornerHalf;
    if (hit) return handle;
  }

  const edgeHalf = EDGE_HIT_SIZE / 2;
  const l = rect.x;
  const r = rect.x + rect.w;
  const t = rect.y;
  const b = rect.y + rect.h;

  // 判断指针是否落在边对应的水平/垂直范围内。
  const inX = x >= l && x <= r;
  const inY = y >= t && y <= b;
  if (inX && Math.abs(y - t) <= edgeHalf) {
    return "n";
  }
  if (inX && Math.abs(y - b) <= edgeHalf) {
    return "s";
  }
  if (inY && Math.abs(x - l) <= edgeHalf) {
    return "w";
  }
  if (inY && Math.abs(x - r) <= edgeHalf) {
    return "e";
  }
  return null;
}

/** 将控制点方向映射为浏览器光标样式。对角方向的两个角共用同一种光标。 */
function getCursorIcon(handle: Handle): string {
  const cursor: Record<Handle, string> = {
    nw: "nwse-resize",
    se: "nwse-resize",
    ne: "nesw-resize",
    sw: "nesw-resize",
    n: "ns-resize",
    s: "ns-resize",
    e: "ew-resize",
    w: "ew-resize"
  }
  return cursor[handle]
}

/** 根据当前指针位置切换绘制、移动、缩放或普通状态的光标。 */
function updateCursor(x: number, y: number): void {
  const canvas = canvasRef.value;
  if (!canvas) return
  if (!rect.value) {
    canvas.style.cursor = "crosshair";
    return;
  }
  const handle = hitHandle(x, y, rect.value);
  if (handle) {
    canvas.style.cursor = getCursorIcon(handle);
    return;
  }
  if (pointInRect(x, y, rect.value)) {
    canvas.style.cursor = "move";
    return;
  }
  canvas.style.cursor = "default"
}
// =========================== 选区几何变换 ===========================

/** 将选区限制在当前 overlay 的 CSS 可视范围内。 */
function clampRect(rect: Rect): Rect {
  const maxW = window.innerWidth;
  const maxH = window.innerHeight;
  const x = Math.min(Math.max(rect.x, 0), maxW);
  const y = Math.min(Math.max(rect.y, 0), maxH);
  const x2 = Math.min(Math.max(rect.x + rect.w, 0), maxW);
  const y2 = Math.min(Math.max(rect.y + rect.h, 0), maxH);

  return normalizeRect(x, y, x2, y2);
}
/** 移动整个选区，并把结果限制在窗口边界内。 */
function moveRect(rect: Rect, dx: number, dy: number): Rect {
  const maxX = window.innerWidth - rect.w;
  const maxY = window.innerHeight - rect.h;

  return {
    x: Math.min(Math.max(rect.x + dx, 0), Math.max(0, maxX)),
    y: Math.min(Math.max(rect.y + dy, 0), Math.max(0, maxY)),
    w: rect.w,
    h: rect.h
  }
}
/**
 * 按控制点调整选区大小。
 *
 * 先移动对应的边，再重新标准化矩形，因此拖过对边后仍能继续调整，
 * 不会出现负宽高或方向反转导致的绘制异常。
 */
function resizeRect(rect: Rect, handle: Handle, dx: number, dy: number): Rect {
  let left = rect.x;
  let top = rect.y;
  let right = rect.x + rect.w;
  let bottom = rect.y + rect.h;

  if (handle.includes("w")) {
    left += dx;
  }

  if (handle.includes("e")) {
    right += dx;
  }

  if (handle.includes("n")) {
    top += dy;
  }

  if (handle.includes("s")) {
    bottom += dy;
  }

  return clampRect(normalizeRect(left, top, right, bottom));
}
// =========================== 指针事件状态机 ===========================

/**
 * 开始一次绘制、移动或缩放。
 *
 * Pointer Capture 保证指针离开 canvas 边缘后仍能收到后续 move/up，尤其适合
 * 贴近虚拟桌面边缘的选区；toolbar 的点击由自身 stop 防止冒泡到 canvas。
 */
function onPointerDown(e: PointerEvent): void {
  // 只用主键开始框选，避免右键或多指触控意外改变选区。
  if (e.pointerType === "mouse" && e.button !== 0) return;
  const canvas = canvasRef.value;
  if (!canvas) return;
  activePointerId = e.pointerId;
  canvas.setPointerCapture?.(e.pointerId);
  toolbarVisible.value = false;
  const point = getPoint(e);
  startMouse = point;
  startRect = rect.value ? { ...rect.value } : null;
  if (rect.value) {
    const handle = hitHandle(point.x, point.y, rect.value);
    if (handle) {
      toolbarVisible.value = false;
      mode = "resizing";
      activeHandle = handle;
      return;
    }
    if (pointInRect(point.x, point.y, rect.value)) {
      toolbarVisible.value = false;
      mode = "moving";
      activeHandle = null;
      return;
    }
    // 已有选区且点击外部：保留选区并显示工具条，不立即清空。
    mode = "selected";
    activeHandle = null;
    toolbarVisible.value = true;
    scheduleDraw();
    return
  }
  // 没有选区时开始新的绘制。
  toolbarVisible.value = false;
  mode = "drawing";
  activeHandle = null;
  rect.value = { x: point.x, y: point.y, w: 0, h: 0 };
}
/** 根据指针移动更新当前状态对应的矩形，并合并重绘。 */
function onPointerMove(e: PointerEvent): void {
  if (activePointerId !== null && e.pointerId !== activePointerId) return;
  const point = getPoint(e);
  if (mode === "idle" || mode === "selected") {
    updateCursor(point.x, point.y);
    return;
  }
  const dx = point.x - startMouse.x;
  const dy = point.y - startMouse.y;

  if (mode === "drawing") {
    rect.value = clampRect(normalizeRect(startMouse.x, startMouse.y, point.x, point.y));
  }
  if (mode === "moving" && startRect) {
    rect.value = moveRect(startRect, dx, dy);
  }
  if (mode === "resizing" && startRect && activeHandle) {
    rect.value = resizeRect(startRect, activeHandle, dx, dy);
  }
  scheduleDraw();
}

/**
 * 结束一次指针操作。
 *
 * 小于 5px 的选区视为误触；有效绘制进入 selected 状态并显示工具条，
 * 移动/缩放结束后也回到 selected。
 */
function onPointerUp(e: PointerEvent): void {
  if (activePointerId !== null && e.pointerId !== activePointerId) return;
  const canvas = canvasRef.value;
  if (canvas && activePointerId === e.pointerId && canvas.hasPointerCapture?.(e.pointerId)) {
    canvas.releasePointerCapture(e.pointerId);
  }
  activePointerId = null;
  if (mode === "idle") return;
  if (mode === "drawing") {
    const crt = rect.value;
    // 选区太小，按误触处理并回到未开始状态。
    if (!crt || crt.w < 5 || crt.h < 5) {
      rect.value = null;
      mode = "idle";
      toolbarVisible.value = false;
      scheduleDraw();
      return;
    }
    mode = "selected";
    activeHandle = null;
    emit("lock", {
      x: crt.x,
      y: crt.y,
      w: crt.w,
      h: crt.h,
    });
    toolbarVisible.value = true;
    scheduleDraw();
    updateCursor(e.clientX, e.clientY)
    return;
  }
  mode = rect.value ? "selected" : "idle";
  activeHandle = null;
  toolbarVisible.value = Boolean(rect.value);
  scheduleDraw();
}

/** 系统在拖拽过程中取消 pointer 时，释放捕获并恢复可继续框选的状态。 */
function onPointerCancel(e: PointerEvent): void {
  if (activePointerId !== null && e.pointerId !== activePointerId) return;
  const canvas = canvasRef.value;
  if (canvas && activePointerId === e.pointerId && canvas.hasPointerCapture?.(e.pointerId)) {
    canvas.releasePointerCapture(e.pointerId);
  }
  activePointerId = null;
  mode = rect.value ? "selected" : "idle";
  activeHandle = null;
  toolbarVisible.value = Boolean(rect.value);
  scheduleDraw();
}
/** 点击搜题：隐藏工具条，把选区交给父组件和主进程。 */
function handleConfirm(): void {
  if (!rect.value) return;
  toolbarVisible.value = false;
  emit("selected", rect.value);
}
/** 点击复制截图。 */
function handleCopy(): void {
  if (!rect.value) return;
  toolbarVisible.value = false;
  emit("copy", rect.value);
}
/** 点击保存截图。 */
function handleSave(): void {
  if (!rect.value) return;
  toolbarVisible.value = false;
  emit("save", rect.value);
}
/** 点击取消并关闭蒙层。 */
function handleCancel(): void {
  toolbarVisible.value = false;
  emit("cancel");
}
/** Escape 取消，作为主进程全局快捷键之外的第二层保障。 */
function onKeyDown(e: KeyboardEvent): void {
  if (e.key === "Escape") emit("cancel");
}
/** 点击提取文字。 */
function handleOcr(): void {
  toolbarVisible.value = false;
  if (!rect.value) return;
  emit("extract", rect.value);
  return;
}

/**
 * 按设备像素比设置 Canvas backing store，保持高 DPI 屏幕上的边框和文字清晰。
 *
 * CSS 坐标仍以逻辑像素计算，只有 backing store 使用 DPR 放大。另加总像素
 * 上限，避免跨屏透明窗口在高分辨率环境中分配过大的画布内存。
 */
function resizeCanvas(): void {
  const canvas = canvasRef.value;
  if (!canvas) return;

  const cssWidth = Math.max(1, window.innerWidth);
  const cssHeight = Math.max(1, window.innerHeight);
  const pixelRatioLimit = Math.sqrt(
    MAX_CANVAS_BACKING_PIXELS / (cssWidth * cssHeight),
  );
  // 极大的虚拟桌面可能使安全 DPR 低于 0.25，不要强行抬高，否则会突破
  // backing store 的内存上限。
  canvasDpr = Math.max(
    0.1,
    Math.min(window.devicePixelRatio || 1, 3, pixelRatioLimit),
  );
  let backingWidth = Math.max(1, Math.round(cssWidth * canvasDpr));
  let backingHeight = Math.max(1, Math.round(cssHeight * canvasDpr));
  const backingPixels = backingWidth * backingHeight;
  if (backingPixels > MAX_CANVAS_BACKING_PIXELS) {
    const correction = Math.sqrt(MAX_CANVAS_BACKING_PIXELS / backingPixels);
    canvasDpr = Math.max(0.05, canvasDpr * correction);
    backingWidth = Math.max(1, Math.floor(cssWidth * canvasDpr));
    backingHeight = Math.max(1, Math.floor(cssHeight * canvasDpr));
  }
  canvas.width = backingWidth;
  canvas.height = backingHeight;
  ctx = canvas.getContext("2d");
  ctx?.setTransform(canvasDpr, 0, 0, canvasDpr, 0, 0);
  if (rect.value) rect.value = clampRect(rect.value);
  scheduleDraw();
}

onMounted(() => {
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("resize", resizeCanvas);
  resizeCanvas();
});
onUnmounted(() => {
  window.removeEventListener("keydown", onKeyDown);
  window.removeEventListener("resize", resizeCanvas);
  if (drawFrame !== null) window.cancelAnimationFrame(drawFrame);
  drawFrame = null;
});
</script>

<style scoped>
.selection-canvas {
  display: block;
  width: 100vw;
  height: 100vh;
  cursor: crosshair;
  touch-action: none;
  /* 十字光标，暗示可框选 */
}

.selection-root {
  position: relative;
  width: 100vw;
  height: 100vh;
}

.selection-canvas {
  display: block;
  width: 100vw;
  height: 100vh;
  cursor: crosshair;
}

.selection-toolbar {
  position: fixed;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 3px;
  width: auto;
  min-width: 0;
  padding: 4px;
  border: 1px solid rgba(231, 235, 237, 0.96);
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.96);
  box-shadow:
    0 8px 20px rgba(19, 32, 43, 0.12);
}

.selection-toolbar button {
  width: 30px;
  height: 30px;
  min-width: 30px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--ui-text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.selection-toolbar button svg {
  width: 16px;
  height: 16px;
  stroke: currentColor;
}

.selection-toolbar button:hover {
  background: var(--ui-accent-soft);
  border-color: var(--ui-accent-strong);
  color: var(--ui-accent);
  transform: none;
}

.selection-toolbar button:active {
  transform: translateY(0);
  background: #dff4ea;
}
</style>
