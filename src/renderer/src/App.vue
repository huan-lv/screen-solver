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
  color-scheme: dark;
  --ui-window-radius: 12px;
  --ui-bg: #0b0f14;
  --ui-bg-soft: rgba(14, 19, 26, 0.76);
  --ui-surface: rgba(18, 24, 33, 0.7);
  --ui-surface-strong: rgba(25, 33, 44, 0.86);
  --ui-surface-muted: rgba(255, 255, 255, 0.055);
  --ui-border: rgba(255, 255, 255, 0.1);
  --ui-border-strong: rgba(255, 255, 255, 0.17);
  --ui-text: rgba(246, 248, 251, 0.94);
  --ui-text-muted: rgba(213, 220, 230, 0.68);
  --ui-text-faint: rgba(188, 198, 211, 0.46);
  --ui-accent: #b9c4d6;
  --ui-accent-hover: #d5dde9;
  --ui-accent-soft: rgba(185, 196, 214, 0.11);
  --ui-accent-strong: rgba(185, 196, 214, 0.22);
  --ui-success: #52d6a3;
  --ui-success-soft: rgba(82, 214, 163, 0.14);
  --ui-danger: #ff7474;
  --ui-danger-soft: rgba(255, 116, 116, 0.13);
  --ui-shadow: 0 18px 46px rgba(0, 0, 0, 0.34);
  --ui-shadow-soft: 0 8px 24px rgba(0, 0, 0, 0.22);
  --ui-focus: 0 0 0 3px rgba(185, 196, 214, 0.2);
}

* {
  margin: 0;
  padding: 0;
  box-sizing: border-box;
}

body {
  min-height: 100vh;
  font-family: "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif;
  -webkit-font-smoothing: antialiased;
  color: var(--ui-text);
  background: transparent;
}

html,
body,
#app {
  background: transparent;
}

html,
body,
#app {
  overflow: hidden;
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

button {
  font-family: inherit;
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
  background: rgba(255, 255, 255, 0.03);
}

::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: rgba(201, 210, 224, 0.24);
}

::-webkit-scrollbar-thumb:hover {
  background: rgba(201, 210, 224, 0.36);
}
</style>
