<!-- 全屏框选蒙层页面 -->
<!-- 展示界面就是selectionMask -->
<template>
  <!-- @select会接收到框选完成后的bounds -->
  <!-- 通过 :key="maskKey" 强制 Vue 重建 SelectionMask。 -->
  <SelectionMask @selected="handleSelected" @copy="handleCopy" @save="handleSave" @cancel="handleCancel"
    @extract="handleExtract"/>
</template>

<script setup lang="ts">
import { inject, onMounted, onUnmounted } from "vue";
import SelectionMask from "@renderer/components/SelectionMask.vue";
type Rect = { x: number, y: number, w: number, h: number };
const showToast = inject<
  (message: string, type?: "info" | "success" | "error") => void
>("showToast");

/** 把主进程异常转换为当前 overlay 可见的 Toast，同时保留控制台诊断信息。 */
function reportError(action: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[Overlay] ${action}失败:`, error);
  showToast?.(`${action}失败：${message}`, "error");
}

/** 框选完成 -> 通过 preload bridge 发给主进程截图并执行 OCR/搜题。 */
async function handleSelected(bounds: Rect): Promise<void> {
  try {
    // bounds 可能来自 Vue 响应式对象；复制成普通对象后再跨 IPC 传递，
    // 避免把 Proxy 或额外的响应式元数据带入主进程。
    const plainBounds = {
      x: bounds.x,
      y: bounds.y,
      w: bounds.w,
      h: bounds.h,
    };
    await window.overlayApi.confirmSelection(plainBounds);
  } catch (err) {
    reportError("搜题", err);
  }
}
/** 复制选区截图到系统剪贴板。 */
async function handleCopy(bounds: Rect): Promise<void> {
  try {
    const plainBounds = {
      x: bounds.x,
      y: bounds.y,
      w: bounds.w,
      h: bounds.h,
    };
    await window.overlayApi.copySelection(plainBounds);
    showToast?.("截图已复制", "success");
  } catch (err) {
    reportError("复制截图", err);
  }
}
/** 打开系统保存对话框并保存选区截图。 */
async function handleSave(bounds: Rect): Promise<void> {
  try {
    const plainBounds = {
      x: bounds.x,
      y: bounds.y,
      w: bounds.w,
      h: bounds.h,
    };
    await window.overlayApi.saveSelection(plainBounds);
  } catch (err) {
    reportError("保存截图", err);
  }
}
/** 截图后执行 OCR，并在悬浮窗中展示可复制文字。 */
async function handleExtract(bounds: Rect): Promise<void> {
  try {
    const plainBounds = {
      x: bounds.x,
      y: bounds.y,
      w: bounds.w,
      h: bounds.h,
    };
    await window.overlayApi.extractSelection(plainBounds);
  } catch (err) {
    reportError("提取文字", err);
  }
}
/** Escape 或选区过小 -> 取消当前框选。 */
function handleCancel(): void {
  void window.overlayApi.cancelSelection().catch((error: unknown) => {
    reportError("取消截图", error);
  });
}

let readyTimer: number | null = null;
onMounted(() => {
  // 延迟一个宏任务，让 SelectionMask 先完成 mounted 和首帧初始化，再通知
  // 主进程显示透明窗口，避免用户看到空白或未完成绘制的蒙层。
  readyTimer = window.setTimeout(() => {
    readyTimer = null;
    try {
      window.overlayApi.overlayReady();
    } catch (error) {
      console.error("[Overlay] 发送就绪通知失败:", error);
    }
  }, 0);
});
onUnmounted(() => {
  if (readyTimer !== null) window.clearTimeout(readyTimer);
  readyTimer = null;
});
</script>

<style>
html,
body,
#app {
  background: transparent !important;
  margin: 0;
  padding: 0;
  overflow: hidden;
  border-radius: 10px;
}
</style>
