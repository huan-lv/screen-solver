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
  bottom: 32px;
  left: 50%;
  transform: translateX(-50%);
  padding: 10px 24px;
  border-radius: 8px;
  font-size: 14px;
  z-index: 99999;
  pointer-events: none; /* 不阻挡鼠标事件 */
  white-space: nowrap;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
}
.toast--info {
  background: #2d3436;
  color: #fff;
}
.toast--success {
  background: #00b894;
  color: #fff;
}
.toast--error {
  background: #e17055;
  color: #fff;
}

/* 进入/离开动画 */
.toast-fade-enter-active,
.toast-fade-leave-active {
  transition: all 0.3s ease;
}
.toast-fade-enter-from,
.toast-fade-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(10px);
}
</style>
