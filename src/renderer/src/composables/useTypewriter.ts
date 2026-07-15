/* eslint-disable no-useless-escape */
/**
 * 打字机效果 composable
 *
 * 核心设计：
 * - buffer 数组存储待渲染的文本片段，每个片段按标点拆分
 * - 定时器逐字符消费 buffer，每帧输出一个字符
 * - push() 向 buffer 注入新文本，并自动检查 / 重启定时器
 *
 * 关键修复（ensureTimer）：
 *   onFloatQuestion → reset() → start() → timer 启动 → buffer 空 → stop()
 *   onToken → push() → buffer 有数据但 timer 已停 → ensureTimer() 重启
 *   如果不检查，token 会堆积在 buffer 中永不消费，UI 无任何输出
 */
import { ref, onUnmounted, type Ref } from "vue";

// 按标点拆分文本，实现打字时自然停顿（句号、逗号处略慢）
const SPLIT_RE = /([，。！？；：、\n,\.!\?;:\-])/;

export function useTypewriter(speed: number = 30): {
  displayText: Ref<string>; // 当前已显示的文本
  isTyping: Ref<boolean>; // 是否正在打字
  start: () => void; // 启动打字机
  push: (chunk: string) => void; // 注入新文本
  stop: () => void; // 停止打字机
  reset: () => void; // 重置状态
} {
  const displayText = ref("");
  const isTyping = ref(false);

  // 文本缓冲区：每个元素是一个字符串片段
  let buffer: string[] = [];
  // 定时器句柄
  let timer: ReturnType<typeof setInterval> | null = null;
  // start() 返回的 Promise 的 resolve 函数
  let resolveDone: (() => void) | null = null;

  /**
   * 自动重启定时器
   * 当 buffer 中有待渲染的数据但 timer 已停止时，重新启动消费循环
   * 场景：start() 后 buffer 为空导致 timer 立即停止，后续 push() 需要重新启动
   */
  function ensureTimer(): void {
    if (buffer.length > 0 && !timer) {
      isTyping.value = true;
      timer = setInterval(flush, speed);
    }
  }

  // 定时器回调：每次从 buffer 头部取一个字符渲染
  function flush(): void {
    if (buffer.length === 0) {
      stop();
      resolveDone?.();
      return;
    }
    const first = buffer[0];
    displayText.value += first[0];
    buffer[0] = first.slice(1);
    if (buffer[0].length === 0) buffer.shift();
  }

  // 启动打字机（设置标志位，实际 timer 由 push 触发或 buffer 非空时启动）
  function start(): void {
    isTyping.value = true;
  }

  // 向缓冲区注入新文本，自动按标点拆分为多个片段
  function push(chunk: string): void {
    const parts = chunk.split(SPLIT_RE).filter(Boolean);
    buffer.push(...parts);
    // 关键：确保定时器在运行（解决了 start() 后被空 buffer 立即 stop 的问题）
    ensureTimer();
  }

  // 停止打字机
  function stop(): void {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    isTyping.value = false;
  }

  // 重置：清空所有状态，准备下一次搜题
  function reset(): void {
    stop();
    displayText.value = "";
    buffer = [];
    resolveDone = null;
  }

  // 组件卸载时清理定时器，防止内存泄漏
  onUnmounted(() => stop());

  return { displayText, isTyping, start, push, stop, reset };
}
