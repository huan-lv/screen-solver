<template>
  <!-- Teleport: 将 DOM 渲染到 <body> 末尾，避免被父级
  overflow/transform 影响 -->
  <Teleport to="body">
    <Transition name="toast-fade">
      <div v-if="visible" class="toast" :class="'toast--' + type">
        {{ message }}
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { ref } from "vue";

const visible = ref(false);
const message = ref("");
const type = ref<"info" | "success" | "error">("info");
let hideTimer: ReturnType<typeof setTimeout> | null = null;

/**
   * 显示一条提示，3 秒后自动消失
   * @param msg 提示文字
   * @param t   类型：info（默认灰）/ success（绿）/
  error（红）
   */
function show(msg: string, t: "info" | "success" | "error" = "info"): void {
  // 如果前一条还没消失，先清掉定时器
  if (hideTimer) clearTimeout(hideTimer);

  message.value = msg;
  type.value = t;
  visible.value = true;

  hideTimer = setTimeout(() => {
    visible.value = false;
  }, 3000);
}

// 把 show 方法暴露给父组件（App.vue 通过 ref 获取后，通过
//   provide 下发）
defineExpose({ show });
</script>

<style scoped>
.toast {
  position: fixed;
  right: 22px;
  bottom: 22px;
  left: auto;
  padding: 10px 14px;
  border: 1px solid var(--ui-border);
  border-left: 3px solid var(--ui-text-muted);
  border-radius: 7px;
  font-size: 12px;
  font-weight: 700;
  z-index: 99999;
  pointer-events: none; /* 不阻挡鼠标事件 */
  white-space: nowrap;
  box-shadow:
    0 8px 20px rgba(19, 32, 43, 0.08);
}
.toast--info {
  background: #ffffff;
  color: var(--ui-text);
}
.toast--success {
  border-color: #dfe3e6;
  border-left-color: var(--ui-success);
  background: #ffffff;
  color: var(--ui-text);
}
.toast--error {
  border-color: #f1d1d1;
  border-left-color: var(--ui-danger);
  background: #fff4f4;
  color: #b54545;
}

/* 进入/离开动画 */
.toast-fade-enter-active,
.toast-fade-leave-active {
  transition:
    opacity 0.2s ease,
    transform 0.2s ease;
}
.toast-fade-enter-from,
.toast-fade-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
</style>
