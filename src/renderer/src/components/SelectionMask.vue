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
  <canvas
    ref="canvasRef"
    class="selection-canvas"
    @mousedown="onMouseDown"
    @mousemove="onMouseMove"
    @mouseup="onMouseUp"
  />
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted } from "vue";

const emit = defineEmits<{
  selected: [{ x: number; y: number; w: number; h: number }];
  cancel: [];
}>();

const canvasRef = ref<HTMLCanvasElement | null>(null);
let ctx: CanvasRenderingContext2D | null = null;

// 拖拽状态
let isDragging = false;
let stX = 0,
  stY = 0; // 起点
let ctX = 0,
  ctY = 0; // 当前点

onMounted(() => {
  const canvas = canvasRef.value!;
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  ctx = canvas.getContext("2d");
  drawMask();
});

/** 五层 Canvas 绘制 */
function drawMask(): void {
  if (!ctx) return;
  const w = window.innerWidth,
    h = window.innerHeight;
  ctx.clearRect(0, 0, w, h);

  // 第 1 层：全屏半透明遮罩
  ctx.fillStyle = "rgba(0,0,0,0.5)";
  ctx.fillRect(0, 0, w, h);

  if (isDragging) {
    const rect = normalizeRect(stX, stY, ctX, ctY);

    // 第 2 层：destination-out 挖空选区（擦除遮罩，露出屏幕内容）
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = "rgba(0,0,0,1)";
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);

    // 恢复默认混合模式
    ctx.globalCompositeOperation = "source-over";

    // 第 3 层：蓝色边框
    ctx.strokeStyle = "#4A9EFF";
    ctx.lineWidth = 2;
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);

    // 第 4 层：十字准线（虚线）
    ctx.strokeStyle = "rgba(255, 255, 255, 0.6)";
    ctx.lineWidth = 1;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(rect.x, rect.y + rect.h / 2);
    ctx.lineTo(rect.x + rect.w, rect.y + rect.h / 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(rect.x + rect.w / 2, rect.y);
    ctx.lineTo(rect.x + rect.w / 2, rect.y + rect.h);
    ctx.stroke();
    ctx.setLineDash([]);

    // 第 5 层：尺寸标签 (w × h)
    const label = `${Math.round(rect.w)} × ${Math.round(rect.h)}`;
    ctx.font = "12px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    const labelY = rect.y > 30 ? rect.y - 8 : rect.y + rect.h + 18;
    ctx.fillText(label, rect.x + rect.w / 2, labelY);
  }
}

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
//开始
function onMouseDown(e: MouseEvent): void {
  isDragging = true;
  stX = ctX = e.clientX;
  stY = ctY = e.clientY;
}
//移动--记录现在坐标
function onMouseMove(e: MouseEvent): void {
  if (!isDragging) return;
  ctX = e.clientX;
  ctY = e.clientY;
  drawMask();
}
//完成框选 返回框选坐标
function onMouseUp(): void {
  if (!isDragging) return;
  isDragging = false;
  const rect = normalizeRect(stX, stY, ctX, ctY);
  if (rect.w < 10 || rect.h < 10) {
    emit("cancel");
    return;
  } // 太小视为取消
  emit("selected", rect);
}

// Esc 取消 — 双重保障（快捷键 + 这里）
function onKeyDown(e: KeyboardEvent): void {
  if (e.key === "Escape") emit("cancel");
}
onMounted(() => window.addEventListener("keydown", onKeyDown));
onUnmounted(() => window.removeEventListener("keydown", onKeyDown));
</script>

<style scoped>
.selection-canvas {
  display: block;
  width: 100vw;
  height: 100vh;
  cursor: crosshair; /* 十字光标，暗示可框选 */
}
</style>
