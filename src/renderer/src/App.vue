<template>
  <router-view v-if="['overlay', 'float'].includes($route.name as string)" />
  <AppLayout v-else />
  <!-- Toast -->
  <Toast ref="toastRef" />
</template>

<script setup lang="ts">
import { ref, provide } from "vue";
import Toast from "./components/Toast.vue";
import AppLayout from "@renderer/components/AppLayout.vue";

const toastRef = ref<InstanceType<typeof Toast> | null>(null);

// showToast
function showToast(
  msg: string,
  type: "info" | "success" | "error" = "info",
): void {
  toastRef.value?.show(msg, type);
}
// 3. 通过 provide 下发给所有子组件
//    子组件用 inject('showToast') 即可获取这个函数
provide("showToast", showToast);
</script>

<style>
/* 全局重置 */
:root {
  --ui-bg: #f5f6f8;
  --ui-bg-soft: rgba(255, 255, 255, 0.7);
  --ui-surface: rgba(255, 255, 255, 0.76);
  --ui-surface-strong: rgba(255, 255, 255, 0.94);
  --ui-border: rgba(17, 24, 39, 0.09);
  --ui-border-strong: rgba(17, 24, 39, 0.16);
  --ui-text: #1f2329;
  --ui-text-muted: #5f6875;
  --ui-text-faint: #9aa2ad;
  --ui-accent: #3d6fd8;
  --ui-accent-hover: #315fbd;
  --ui-accent-soft: rgba(61, 111, 216, 0.09);
  --ui-danger: #d95050;
  --ui-shadow: 0 8px 22px rgba(17, 24, 39, 0.07);
  --ui-shadow-soft: 0 3px 12px rgba(17, 24, 39, 0.05);
  --ui-focus: 0 0 0 3px rgba(61, 111, 216, 0.14);
}

* {
  margin: 0;
  padding: 0;
  box-sizing: border-box;
}

body {
  font-family: -apple-system, BlinkMacSystemFont, "Microsoft YaHei", sans-serif;
  -webkit-font-smoothing: antialiased;
  color: var(--ui-text);
  background: var(--ui-bg);
}

button,
input,
select,
textarea {
  font: inherit;
}

button {
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease,
    box-shadow 0.16s ease,
    transform 0.12s ease,
    opacity 0.16s ease;
}

button:focus-visible,
input:focus-visible,
select:focus-visible,
textarea:focus-visible,
a:focus-visible {
  outline: none;
  box-shadow: var(--ui-focus);
}

::-webkit-scrollbar {
  width: 7px;
  height: 7px;
}

::-webkit-scrollbar-track {
  background: transparent;
}

::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: rgba(93, 105, 117, 0.28);
}

::-webkit-scrollbar-thumb:hover {
  background: rgba(93, 105, 117, 0.44);
}
</style>
