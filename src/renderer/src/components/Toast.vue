<template>
  <!-- Teleport: 将 DOM 渲染到 <body> 末尾，避免被父级
  overflow/transform 影响 -->
  <Teleport to="body">
    <Transition name="toast-fade">
      <div
        v-if="visible"
        class="toast"
        :class="[`toast--${type}`, `toast--${placement}`]"
      >
        {{ message }}
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { onUnmounted, ref } from "vue";

withDefaults(defineProps<{ placement?: "app" | "float" }>(), {
  placement: "app",
});

const visible = ref(false);
const message = ref("");
const type = ref<"info" | "success" | "error">("info");
let hideTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * 显示一条提示，3 秒后自动消失。
 *
 * 新消息到达时先取消上一条消息的隐藏定时器，避免旧定时器把刚显示的
 * 新消息提前隐藏。
 *
 * @param msg 提示文字
 * @param t 提示类型：info / success / error
 */
function show(msg: string, t: "info" | "success" | "error" = "info"): void {
  // 如果前一条还没消失，先清掉定时器
  if (hideTimer) clearTimeout(hideTimer);

  message.value = msg;
  type.value = t;
  visible.value = true;

  hideTimer = setTimeout(() => {
    visible.value = false;
    hideTimer = null;
  }, 3000);
}

// 把 show 方法暴露给父组件。App.vue 通过 ref 获取后，再通过 provide 下发。
defineExpose({ show });

// 清理延迟隐藏回调，避免窗口/路由卸载后仍持有组件状态引用。
onUnmounted(() => {
  if (hideTimer !== null) clearTimeout(hideTimer);
  hideTimer = null;
});
</script>

<style scoped>
.toast {
  position: fixed;
  top: 16px;
  left: 50%;
  max-width: calc(100vw - 32px);
  padding: 8px 11px;
  overflow: hidden;
  border: 1px solid #e3e7e9;
  border-radius: 6px;
  background: #ffffff;
  color: var(--ui-text-muted);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  text-align: center;
  text-overflow: ellipsis;
  transform: translateX(-50%);
  z-index: 1000;
  pointer-events: none; /* 不阻挡鼠标事件 */
  white-space: nowrap;
  box-shadow: 0 4px 12px rgba(19, 32, 43, 0.06);
}
.toast--float {
  top: 50px;
}
.toast--info {
  color: var(--ui-text-muted);
}
.toast--success {
  color: #3f474d;
}
.toast--error {
  border-color: #efd5d5;
  background: #fffafa;
  color: #b64f4f;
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
  transform: translate(-50%, -6px);
}
</style>
