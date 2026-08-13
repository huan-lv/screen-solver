<!--
  全屏框选蒙层组件
  核心算法 — Canvas 五层绘制：
    1. 全屏半透明黑 (rgba(0,0,0,0.5))
    2. destination-out 挖空选区 → 选区变透明
    3. 蓝色边框标记选区
    4. 十字准线辅助对齐
    5. 尺寸标签
-->
<template>
  <div class="selection-root">
    <canvas ref="canvasRef" class="selection-canvas" @mousedown="onMouseDown" @mousemove="onMouseMove"
      @mouseup="onMouseUp" />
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
// 未开始|创建选区|选区完成|选区整体移动|拖动边缘选区调整
type Mode = "idle" | "drawing" | "selected" | "moving" | "resizing";
// 调整方向
type Handle = "nw" | "n" | "ne" | "e" | "w" | "s" | "se" | "sw"
// 选区属性
type Rect = { x: number, y: number, w: number, h: number };
// 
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

// 状态机
//当前选区状态
const rect = ref<Rect | null>(null);
let mode: Mode = "idle";
//调整的边
let activeHandle: Handle | null = null;
let startMouse = { x: 0, y: 0 };
let startRect: Rect | null = null;
//
// 画出来的小方块大小
const HANDLE_SIZE = 8;
// 鼠标命中角落的范围
const HANDLE_HIT_SIZE = 12;
// 命中边的范围
const EDGE_HIT_SIZE = 8;
//工具条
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
//工具条显示是否
const toolbarVisible = ref(false);

const canvasRef = ref<HTMLCanvasElement | null>(null);
// canvas画图工具
let ctx: CanvasRenderingContext2D | null = null;



// ===========================辅助函数部分
/** 任意方向拖拽 → 标准化为 (x,y,w,h) 左上角坐标 + 正宽高 */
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
/** 五层 Canvas 绘制 */
// 根据当前状态，把蒙层界面重新画一遍
//canvas不会自动更新 所以每次状态改变就需要调用一次进行覆盖
function drawMask(): void {
  if (!ctx) return;

  const w = window.innerWidth;
  const h = window.innerHeight;

  ctx.clearRect(0, 0, w, h);

  // 第 1 层：全屏半透明遮罩
  ctx.fillStyle = "rgba(0,0,0,0.4)";
  ctx.fillRect(0, 0, w, h);

  const current = rect.value;
  if (!current || current.w <= 0 || current.h <= 0) return;

  // 第 2 层：挖空选区，露出真实屏幕内容
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  ctx.fillStyle = "rgba(0,0,0,1)";
  ctx.fillRect(current.x, current.y, current.w, current.h);
  ctx.restore();

  // 第 3 层：选区边框
  ctx.strokeStyle = "#6ea0ff";
  ctx.lineWidth = 2;
  ctx.strokeRect(current.x, current.y, current.w, current.h);

  // 第 4层：尺寸标签
  const label = `${Math.round(current.w)} × ${Math.round(current.h)}`;
  ctx.font = "12px -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";

  const labelY =
    current.y > 30 ? current.y - 8 : current.y + current.h + 18;

  ctx.fillText(label, current.x + current.w / 2, labelY);

  // 第 5 层：八个拖拽控制点
  // 边界上的8个调整大小的点
  drawHandles(current);
}
//drawHandles 绘制8个控制点的位置
function drawHandles(crt: Rect): void {
  if (!ctx) return;
  const handles = getHandles(crt);
  // 控制点大小
  const half = HANDLE_SIZE / 2;

  ctx.save();

  for (const point of Object.values(handles)) {
    ctx.fillStyle = "#fff";
    ctx.strokeStyle = "#6ea0ff";
    ctx.lineWidth = 1;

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

//当前鼠标坐标
function getPoint(e: MouseEvent): { x: number, y: number } {
  return {
    x: e.clientX,
    y: e.clientY
  }
}
// 判断鼠标是否在选区内---
function pointInRect(x: number, y: number, rect: Rect): boolean {
  return (
    x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h
  )
}
//获取八个可调整选区的位置
// record表示键值对类型的值，<键，值>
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
//首先判断鼠标是否在4个边角附近
function hitHandle(x: number, y: number, rect: Rect): Handle | null {
  // 后续根据返回的对应getHandles的值进行鼠标样式的更新
  const handles = getHandles(rect);
  // 先判断是否在四个角落
  const corener: Handle[] = ["nw", "ne", "sw", "se"];
  // 规定范围
  const cornerHalf = HANDLE_HIT_SIZE / 2;

  for (const handle of corener) {
    const point = handles[handle];
    // 判断鼠标是不是在四个角的周围
    const hit =
      x >= point.x - cornerHalf &&
      x <= point.x + cornerHalf &&
      y >= point.y - cornerHalf &&
      y <= point.y + cornerHalf;
    //在就返回对应的handle("nw"...)
    if (hit) return handle;
  }
  // 判断边
  const edgeHalf = EDGE_HIT_SIZE / 2;
  // 当前选区四个位置
  const l = rect.x;
  const r = rect.x + rect.w;
  const t = rect.y;
  const b = rect.y + rect.h;

  // 判断当前鼠标是否在横轴x区域内
  const inX = x >= l && x <= r;
  // 竖轴y
  const inY = y >= t && y <= b;
  // 进一步判断
  // 当满足inX时判断y轴
  // 反之同理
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

// 当鼠标移动到对应点是需要改变光标变为对应可调整Rect的样式
// 对立的点的光标一样 8个点需要4种不同的光标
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
  //根据对应点返回对应光标
  return cursor[handle]
}
//上面五个函数都是为了这个函数
// 更新鼠标样式
function updateCursor(x: number, y: number): void {
  const canvas = canvasRef.value;
  if (!canvas) return
  if (!rect.value) {
    canvas.style.cursor = "crosshair";
    return;
  }
  // 传入此时鼠标的位置x y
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
// ==================
// 限制选区不超出容器
function clampRect(rect: Rect): Rect {
  const maxW = window.innerWidth;
  const maxH = window.innerHeight;
  //这里是限制初始坐标
  const x = Math.min(Math.max(rect.x, 0), maxW);
  const y = Math.min(Math.max(rect.y, 0), maxH);
  //限制终点坐标
  const x2 = Math.min(Math.max(rect.x + rect.w, 0), maxW);
  const y2 = Math.min(Math.max(rect.y + rect.h, 0), maxH);

  return normalizeRect(x, y, x2, y2);
}
//移动整个选区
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
// 拖动边缘调整选区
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
// ==========================


// mousedown
// 点中边角 -> resizing
// 点中选区内部 -> moving
// 点到选区外 -> 重新 drawing
// 没有选区 -> drawing
function onMouseDown(e: MouseEvent): void {
  toolbarVisible.value = false;
  //当前鼠标坐标
  const point = getPoint(e);
  startMouse = point;
  startRect = rect.value ? { ...rect.value } : null;
  // 判断是否存在选区了
  // 存在选区就判断位置
  if (rect.value) {
    const handle = hitHandle(point.x, point.y, rect.value);
    //如果在resize边缘
    if (handle) {
      toolbarVisible.value = false;
      mode = "resizing";
      activeHandle = handle;
      return;
    }
    // 在选区内
    if (pointInRect(point.x, point.y, rect.value)) {
      toolbarVisible.value = false;
      mode = "moving";
      activeHandle = null;
      return;
    }
    //有选区且在选区外点击
    mode = "selected";
    activeHandle = null;
    toolbarVisible.value = true;
    drawMask();
    return
  }
  // //不存在则正常绘制
  toolbarVisible.value = false;
  mode = "drawing";
  activeHandle = null;
  rect.value = { x: point.x, y: point.y, w: 0, h: 0 };
}
//移动--记录现在坐标
function onMouseMove(e: MouseEvent): void {
  // 当前鼠标坐标
  const point = getPoint(e);
  // 若鼠标正常移动或选区已经结束
  if (mode === "idle" || mode === "selected") {
    updateCursor(point.x, point.y);
    return;
  }
  //确认选区-这是此时鼠标对应的选区位置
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
  //更新选区
  drawMask();
}
//完成框选 创建选区
function onMouseUp(e: MouseEvent): void {
  if (mode === "idle") return;
  if (mode === "drawing") {
    const crt = rect.value;
    // 选区太小重新绘制
    if (!crt || crt.w < 5 || crt.h < 5) {
      rect.value = null;
      mode = "idle";
      toolbarVisible.value = false;
      drawMask();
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
    drawMask();
    updateCursor(e.clientX, e.clientY)
    return;
  }
  mode = rect.value ? "selected" : "idle";
  activeHandle = null;
  toolbarVisible.value = Boolean(rect.value);
  drawMask();
}
// 点击搜题
function handleConfirm(): void {
  if (!rect.value) return;
  // 
  emit("selected", rect.value);
}
//复制
function handleCopy(): void {
  if (!rect.value) return;
  emit("copy", rect.value);
}
//保存
function handleSave(): void {
  if (!rect.value) return;
  emit("save", rect.value);
}
//取消按钮
function handleCancel(): void {
  toolbarVisible.value = false;
  emit("cancel");
}
// Esc 取消 — 双重保障（快捷键 + 这里）
function onKeyDown(e: KeyboardEvent): void {
  if (e.key === "Escape") emit("cancel");
}
//提取
function handleOcr(): void {
  toolbarVisible.value = false;
  if (!rect.value) return;
  emit("extract", rect.value);
  return;
}

onMounted(() => window.addEventListener("keydown", onKeyDown));
onMounted(() => {
  const canvas = canvasRef.value!;
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  ctx = canvas.getContext("2d");
  drawMask();
});
onUnmounted(() => window.removeEventListener("keydown", onKeyDown));
</script>

<style scoped>
.selection-canvas {
  display: block;
  width: 100vw;
  height: 100vh;
  cursor: crosshair;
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
  gap: 4px;
  width: auto;
  min-width: 0;
  padding: 4px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 7px;
  background: rgba(18, 20, 24, 0.68);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.22);
  backdrop-filter: blur(12px);
}

.selection-toolbar button {
  width: 32px;
  height: 32px;
  min-width: 32px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: rgba(255, 255, 255, 0.82);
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
  background: rgba(255, 255, 255, 0.18);
  border-color: rgba(255, 255, 255, 0.22);
  color: #fff;
  transform: translateY(-1px);
}

.selection-toolbar button:active {
  transform: translateY(0);
  background: rgba(255, 255, 255, 0.16);
}

/* .selection-toolbar button:first-child {
  border-color: rgba(255, 255, 255, 0.28);
  background: rgba(255, 255, 255, 0.2);
  color: #fff;
}

.selection-toolbar button:first-child:hover {
  background: rgba(255, 255, 255, 0.28);
} */
</style>
