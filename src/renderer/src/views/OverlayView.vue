<!-- 全屏框选蒙层页面 -->
<!-- 展示界面就是selectionMask -->
<template>
  <!-- @select会接收到框选完成后的bounds -->
  <!-- 通过 :key="maskKey" 强制 Vue 重建 SelectionMask。 -->
  <SelectionMask :key="maskKey" @selected="handleSelected" @copy="handleCopy" @save="handleSave" @cancel="handleCancel"
    @extract="handleExtract" />
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted } from "vue";
import SelectionMask from "@renderer/components/SelectionMask.vue";
type Rect = { x: number, y: number, w: number, h: number };
const maskKey = ref(0);
let disposeDisplayChanged: (() => void) | null = null;
/** 框选完成 → IPC 发给主进程截图 + OCR */
async function handleSelected(bounds: Rect): Promise<void> {
  try {
    // 避免直接传入proxy对象
    const plainBounds = {
      x: bounds.x,
      y: bounds.y,
      w: bounds.w,
      h: bounds.h
    }
    await window.overlayApi.confirmSelection(plainBounds);
  } catch (err) {
    console.error("截图失败", err);
  }
}
//复制
async function handleCopy(bounds: Rect): Promise<void> {
  console.log("复制图片")
  const plainBounds = {
    x: bounds.x,
    y: bounds.y,
    w: bounds.w,
    h: bounds.h
  }
  await window.overlayApi.copySelection(plainBounds)
  return
}
//
function handleSave(bounds: Rect): void {
  console.log("保存图片，下一步接 IPC：", bounds);
}
//
async function handleExtract(bounds: Rect): Promise<void> {
  const plainBounds = {
    x: bounds.x,
    y: bounds.y,
    w: bounds.w,
    h: bounds.h
  }
  await window.overlayApi.extractSelection(plainBounds)
  return
}
/** Esc 或选区过小 → 取消 */
function handleCancel(): void {
  window.overlayApi.cancelSelection();
}

onMounted(() => {
  disposeDisplayChanged = window.overlayApi.onDisplayChanged(() => {
    maskKey.value += 1;
  });
});

onUnmounted(() => {
  disposeDisplayChanged?.();
  disposeDisplayChanged = null;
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
}
</style>
