<template>
  <router-view v-if="routerReady && isAuxiliaryWindow" />
  <AppLayout v-else-if="routerReady" />
  <!-- Toast -->
  <Toast ref="toastRef" :placement="toastPlacement" />
</template>

<script setup lang="ts">
import { computed, ref, provide } from "vue";
import { useRoute, useRouter } from "vue-router";
import Toast from "./components/Toast.vue";
import AppLayout from "@renderer/components/AppLayout.vue";

const route = useRoute();
const router = useRouter();
const toastRef = ref<InstanceType<typeof Toast> | null>(null);
const routerReady = ref(false);
const isAuxiliaryWindow = computed(
  () => route.name === "overlay" || route.name === "float",
);
const toastPlacement = computed<"app" | "float">(() =>
  route.name === "float" ? "float" : "app",
);

void router.isReady().then(() => {
  routerReady.value = true;
});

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
  color-scheme: light;
  --ui-window-radius: 12px;
  --ui-font-display: "Noto Serif SC", "Source Han Serif SC", "Songti SC", STSong, serif;
  --ui-font-body: "Noto Sans SC", "Microsoft YaHei UI", "PingFang SC", sans-serif;
  --ui-bg: #f7f8fa;
  --ui-bg-soft: #fafbfc;
  --ui-surface: #ffffff;
  --ui-surface-strong: #ffffff;
  --ui-surface-muted: #f3f5f6;
  --ui-border: #e9edef;
  --ui-border-strong: #dfe5e8;
  --ui-text: #202124;
  --ui-text-muted: #69717a;
  --ui-text-faint: #9aa2aa;
  --ui-accent: #24292e;
  --ui-accent-hover: #0f1419;
  --ui-accent-soft: #f1f3f4;
  --ui-accent-strong: #dfe3e6;
  --ui-success: #3b4248;
  --ui-success-soft: #f4f6f7;
  --ui-danger: #d05353;
  --ui-danger-soft: #fff1f1;
  --ui-shadow: 0 8px 24px rgba(19, 32, 43, 0.06);
  --ui-shadow-soft: 0 2px 8px rgba(19, 32, 43, 0.04);
  --ui-focus: 0 0 0 3px rgba(36, 41, 46, 0.12);
}

* {
  margin: 0;
  padding: 0;
  box-sizing: border-box;
}

body {
  min-height: 100vh;
  font-family: var(--ui-font-body);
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
  background: transparent;
}

::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: #dfe5e8;
}

::-webkit-scrollbar-thumb:hover {
  background: #c5cdd2;
}
</style>
