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
  bottom: 24px;
  left: 50%;
  transform: translateX(-50%);
  padding: 8px 16px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 8px;
  font-size: 13px;
  font-weight: 600;
  z-index: 99999;
  pointer-events: none; /* 不阻挡鼠标事件 */
  white-space: nowrap;
  box-shadow:
    0 14px 32px rgba(0, 0, 0, 0.34),
    inset 0 1px 0 rgba(255, 255, 255, 0.06);
  backdrop-filter: blur(16px);
}
.toast--info {
  background: rgba(18, 24, 33, 0.86);
  color: #fff;
}
.toast--success {
  background: rgba(39, 126, 99, 0.88);
  color: #fff;
}
.toast--error {
  background: rgba(168, 58, 66, 0.9);
  color: #fff;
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
  transform: translateX(-50%) translateY(10px);
}
</style>
