/* eslint-disable no-useless-escape */
/**
 * 打字机效果 composable
 *
 * 核心设计：
 * - buffer 数组存储待渲染的文本片段，每个片段按标点拆分
 * - 定时器按积压量消费 buffer，低积压逐字符、高积压批量追赶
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
  // 当前片段的读取偏移。按片段切片而不是逐字符 slice，避免长答案
  // 在打字机追赶阶段反复分配字符串。
  let bufferOffset = 0;
  // 维护待消费字符数，避免每个定时 tick 重新遍历整个 buffer。
  let pendingChars = 0;
  // 定时器句柄
  let timer: ReturnType<typeof setInterval> | null = null;
  // 预留的完成回调；当前 composable 通过 isTyping 状态通知外层。
  let resolveDone: (() => void) | null = null;

  /**
   * 自动重启定时器。
   *
   * start() 可能先于第一个 token 到达，此时 buffer 为空，定时器会停止；
   * 后续 push() 必须重新启动消费循环，否则 token 会永久堆积在 buffer 中。
   */
  function ensureTimer(): void {
    if (buffer.length > 0 && !timer) {
      isTyping.value = true;
      timer = setInterval(flush, speed);
    }
  }

  /**
   * 定时器回调：从 buffer 头部消费当前 tick 的字符预算。
   *
   * 积压较小时逐字输出，积压较大时提高每 tick 消费量，避免网络流结束后
   * UI 还需要几分钟才能追上；每个 tick 只更新一次响应式字符串。
   */
  function flush(): void {
    if (buffer.length === 0 || pendingChars <= 0) {
      pendingChars = 0;
      stop();
      resolveDone?.();
      return;
    }

    // 正常情况下保持逐字显示；当网络流入速度明显高于渲染速度时，
    // 按积压量逐步提高每 tick 的消费量，避免长答案在 AI 已结束后仍
    // 以 30ms/字的速度播放数分钟。积压较小时仍保留原有的打字感。
    const charsPerTick =
      pendingChars > 3_000
        ? 12
        : pendingChars > 1_000
          ? 8
          : pendingChars > 300
            ? 4
            : pendingChars > 100
              ? 2
              : 1;

    let remaining = charsPerTick;
    let output = "";
    while (remaining > 0 && buffer.length > 0) {
      const first = buffer[0];
      const available = first.length - bufferOffset;
      const take = Math.min(remaining, available);
      output += first.slice(bufferOffset, bufferOffset + take);
      bufferOffset += take;
      pendingChars -= take;
      remaining -= take;
      if (bufferOffset >= first.length) {
        buffer.shift();
        bufferOffset = 0;
      }
    }
    // 每个 tick 只触发一次响应式字符串更新，而不是每个字符更新一次，
    // 可以明显降低长答案下的 Vue 和 Markdown 工作量。
    if (output) {
      displayText.value += output;
    }

    if (pendingChars <= 0 || buffer.length === 0) {
      pendingChars = 0;
      stop();
      resolveDone?.();
    }
  }

  /** 标记打字机已启动；真正的 interval 在有文本时由 ensureTimer 创建。 */
  function start(): void {
    isTyping.value = true;
  }

  /** 注入新的流式文本，按标点拆分片段并确保消费定时器处于运行状态。 */
  function push(chunk: string): void {
    const parts = chunk.split(SPLIT_RE).filter(Boolean);
    pendingChars += parts.reduce((total, part) => total + part.length, 0);
    buffer.push(...parts);
    // 关键：确保定时器在运行（解决了 start() 后被空 buffer 立即 stop 的问题）
    ensureTimer();
  }

  /** 停止并丢弃待显示文本，防止停止后迟到 token 再次拉起定时器。 */
  function stop(): void {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    // 主动停止时丢弃待渲染队列，避免迟到的 token 又把定时器重新拉起。
    buffer = [];
    bufferOffset = 0;
    pendingChars = 0;
    isTyping.value = false;
  }

  /** 清空显示文本、队列和定时器状态，准备下一次搜题。 */
  function reset(): void {
    stop();
    displayText.value = "";
    buffer = [];
    bufferOffset = 0;
    pendingChars = 0;
    resolveDone = null;
  }

  // 组件卸载时清理定时器，防止窗口关闭后仍持有回调。
  onUnmounted(() => stop());

  return { displayText, isTyping, start, push, stop, reset };
}
