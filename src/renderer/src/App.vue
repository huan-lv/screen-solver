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
* {
  margin: 0;
  padding: 0;
  box-sizing: border-box;
}
body {
  font-family: -apple-system, BlinkMacSystemFont, "Microsoft YaHei", sans-serif;
  -webkit-font-smoothing: antialiased;
}
</style>
