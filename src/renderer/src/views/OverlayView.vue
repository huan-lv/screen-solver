<!-- 全屏框选蒙层页面 -->
<!-- 展示界面就是selectionMask -->
<template>
  <!-- @select会接收到框选完成后的bounds -->
  <SelectionMask @selected="handleSelected" @cancel="handleCancel" />
</template>

<script setup lang="ts">
import SelectionMask from "@renderer/components/SelectionMask.vue";

/** 框选完成 → IPC 发给主进程截图 + OCR */
async function handleSelected(bounds: {
  x: number;
  y: number;
  w: number;
  h: number;
}): Promise<void> {
  try {
    // 传入框选范围--进行截图
    await window.overlayApi.confirmSelection(bounds);
  } catch (err) {
    console.error("截图失败", err);
  }
}

/** Esc 或选区过小 → 取消 */
function handleCancel(): void {
  window.overlayApi.cancelSelection();
}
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
