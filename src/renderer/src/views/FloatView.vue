<!-- 悬浮窗 — 两步搜题：先编辑确认 → 再 AI 回答 -->
<template>
  <div class="float-window">
    <div class="title-bar">
      <span class="title">Screen Solver</span>
      <div class="title-actions">
        <button class="btn-continue" title="继续搜题" @click="handleContinue">
          ⟳
        </button>
        <button class="btn-close" @click="handleClose">×</button>
      </div>
    </div>

    <!-- 编辑模式：OCR 文字可修改，确认后发 AI -->
    <div v-if="mode === 'edit'" class="edit-area">
      <div class="edit-label">补充或修改题目（可编辑）：</div>
      <textarea ref="editRef" v-model="editText" class="edit-input" placeholder="OCR 识别结果，可修改补充..."
        spellcheck="false"
        @keydown.ctrl.enter="handleConfirm" />
      <button class="btn-confirm" :disabled="!editText.trim()" @click="handleConfirm">
        确认搜题
      </button>
      <p class="edit-hint">编辑后点"确认搜题"或按 Ctrl+Enter</p>
    </div>
    <!-- 提字模式：仅ocr然后展示 -->
    <div v-else-if="mode === 'ocr'" class="ocr-area">
      <div class="ocr-header">
        <span>提取文字</span>
      </div>
      <textarea v-model="editText" class="ocr-textarea" spellcheck="false" />
      <div class="ocr-actions">
        <button @click="handleCopyOcrText">复制文字</button>
        <button @click="handleClose">关闭</button>
      </div>
    </div>
    <!-- 查看模式：题目只读 + AI 回答 -->
    <template v-else>
      <div class="source-panel">
        <div class="source-head">
          <span>OCR 原文</span>
          <button @click="handleCopyQuestion">复制原文</button>
          <button v-if="!isEditingSource" @click="handleEditSource">编辑</button>
        </div>

        <textarea v-if="isEditingSource" v-model="editText" class="source-input" spellcheck="false" />

        <div v-else class="source-text">
          {{ questionText }}
        </div>

        <div v-if="isEditingSource" class="source-actions">
          <button @click="handleCancelEditSource">取消</button>
          <button :disabled="!editText.trim()" @click="handleReSearch">
            重新搜索
          </button>
        </div>
      </div>

      <div ref="answerRef" class="answer">
        <div v-if="plainStreaming" class="markdown-body plain-streaming">
          {{ displayText }}
        </div>
        <div v-else class="markdown-body" v-html="renderedMarkdown" />
        <span v-if="isStreaming" class="cursor">|</span>
      </div>

      <div class="actions">
        <button :disabled="!hasAnswer" @click="handleCopy">复制答案</button>
        <button v-if="isStreaming" @click="handleStop">停止</button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import {
  ref,
  computed,
  nextTick,
  onMounted,
  inject,
  onUnmounted,
  watch,
} from "vue";
import { marked } from "marked";
import { useTypewriter } from "@renderer/composables/useTypewriter";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const showToast = inject<(...args: any[]) => void>("showToast")!;
const {
  displayText,
  isTyping: isStreaming,
  start,
  push,
  reset,
  stop,
} = useTypewriter();

// 悬浮窗有三种互斥模式：
// edit = OCR 后等待用户校对；ocr = 只展示可复制文字；view = 展示题目和 AI 流。
const mode = ref<"edit" | "view" | "ocr">("edit");
const questionText = ref("");
const questionExpanded = ref(false);
// 页面上的答案由打字机 composable 维护。复制答案时才需要完整原文，所以先
// 按 token 保存片段，避免每个 token 都拼接一次完整字符串导致 O(n²) 复制。
const answerParts: string[] = [];
const hasAnswer = ref(false);
const editText = ref("");
// 只接收当前搜索会话的 token；停止或切题后，迟到的 token 必须丢弃。
const acceptTokens = ref(false);
const editRef = ref<HTMLTextAreaElement | null>(null);
const answerRef = ref<HTMLElement | null>(null);
// 当前是否正在编辑已经展示的 OCR 原文。
const isEditingSource = ref(false)

/** 仅允许常见安全协议，防止 AI 返回的链接执行 javascript:。 */
const SAFE_URL_RE = /^(?:https?:|mailto:|#|\/(?!\/))/i;

/**
 * 清理 marked 生成的 HTML，再交给 v-html。
 *
 * marked 会保留 Markdown 中的原始 HTML。这里先放进 inert template，删除脚本、
 * 外部媒体、表单和事件属性，避免 AI 返回的内容获得脚本执行或外部加载能力。
 */
function sanitizeMarkdownHtml(html: string): string {
  const template = document.createElement("template");
  template.innerHTML = html;

  template.content
    .querySelectorAll(
      "script,style,iframe,object,embed,form,input,button,meta,link,base,svg,math,foreignObject,img,picture,source,audio,video,track",
    )
    .forEach((element) => element.remove());

  template.content.querySelectorAll("*").forEach((element) => {
    Array.from(element.attributes).forEach((attribute) => {
      const name = attribute.name.toLowerCase();
      const value = attribute.value.trim();
      const isUrlAttribute =
        name === "href" || name === "src" || name === "action" || name === "formaction" ||
        name === "srcset" || name.endsWith(":href");

      if (
        name.startsWith("on") ||
        name === "style" ||
        name === "ping" ||
        (isUrlAttribute && !SAFE_URL_RE.test(value))
      ) {
        element.removeAttribute(attribute.name);
      }
    });
  });

  return template.innerHTML;
}

// 流式 token 高频到达时限频重新解析 Markdown，避免每个字符都触发全量解析；
// 同时限制自定义 AI 服务返回超长内容时的渲染开销。
const renderedMarkdown = ref("");
const MARKDOWN_RENDER_INTERVAL_MS = 50;
const MARKDOWN_RENDER_INTERVAL_MEDIUM_MS = 90;
const MARKDOWN_RENDER_INTERVAL_LONG_MS = 160;
// 长文档每个打字机 tick 都重新解析和清理会产生近似 O(n²) 成本。超过阈值后，
// 流式阶段只用 Vue 转义文本展示，等队列清空后再完整解析一次。
const MARKDOWN_STREAM_PARSE_LIMIT = 20_000;
const markdownFinalizing = ref(false);
const plainStreaming = computed(
  () =>
    (isStreaming.value || markdownFinalizing.value) &&
    displayText.value.length > MARKDOWN_STREAM_PARSE_LIMIT,
);
let markdownTimer: ReturnType<typeof setTimeout> | null = null;

/** 根据当前答案长度决定 Markdown 重解析间隔，长答案降低刷新频率。 */
function markdownRenderInterval(length: number): number {
  if (length > 12_000) return MARKDOWN_RENDER_INTERVAL_LONG_MS;
  if (length > 4_000) return MARKDOWN_RENDER_INTERVAL_MEDIUM_MS;
  return MARKDOWN_RENDER_INTERVAL_MS;
}

/**
 * 安排一次 Markdown 渲染。
 *
 * 非强制调用会被限频；长答案在流式阶段跳过解析，依靠 isStreaming 结束监听
 * 触发最终渲染。
 */
function scheduleMarkdownRender(force = false): void {
  // Vue 插值会自动转义，成本远低于 marked.parse 加 DOM 遍历。长流阶段跳过
  // Markdown 工作，下面的 isStreaming watcher 会在打字机队列结束时补最终渲染。
  if (!force && plainStreaming.value) return;
  if (markdownTimer !== null) {
    if (!force) return;
    clearTimeout(markdownTimer);
    markdownTimer = null;
  }
  markdownTimer = setTimeout(() => {
    markdownTimer = null;
    if (!displayText.value) {
      renderedMarkdown.value = "";
      markdownFinalizing.value = false;
      return;
    }
    try {
      renderedMarkdown.value = sanitizeMarkdownHtml(
        marked.parse(displayText.value) as string,
      );
    } catch {
      renderedMarkdown.value = "";
    } finally {
      markdownFinalizing.value = false;
    }
  }, force ? 0 : markdownRenderInterval(displayText.value.length));
}

/** 清理延迟中的 Markdown 任务和上一次渲染结果，准备下一次搜索。 */
function resetMarkdownRender(): void {
  if (markdownTimer !== null) {
    clearTimeout(markdownTimer);
    markdownTimer = null;
  }
  renderedMarkdown.value = "";
  markdownFinalizing.value = false;
}

watch(displayText, () => scheduleMarkdownRender(), { flush: "post" });
watch(isStreaming, (streaming, wasStreaming) => {
  if (!streaming && wasStreaming) {
    if (displayText.value.length > MARKDOWN_STREAM_PARSE_LIMIT) {
      markdownFinalizing.value = true;
    }
    scheduleMarkdownRender(true);
  }
});

let scrollFrame: number | null = null;

/**
 * 开始一次新的搜题。
 *
 * 先切到查看模式并重置答案、Markdown 和打字机状态，再通过 preload bridge
 * 通知主进程创建/复用 AI 请求。
 */
function startSearch(text: string): void {
  const question = text.trim();
  if (!question) {
    showToast("题目内容不能为空", "error");
    return;
  }
  // 先进入查看模式，让用户确认后的题目和流式答案有稳定容器。
  mode.value = "view";
  questionText.value = question;
  questionExpanded.value = false;
  answerParts.length = 0;
  hasAnswer.value = false;
  resetMarkdownRender();
  acceptTokens.value = true;
  reset();
  start();
  // 通过 IPC 把编辑后的文字交给主进程，主进程负责网络请求和流式转发。
  window.floatApi.confirmSolve(question);
}

const dispose: Array<() => void> = []
onMounted(() => {
  // 接收主进程发来的题目/模式。监听器返回注销函数，卸载时统一清理。
  const rem1 = window.aiApi.onFloatQuestion((text: string, m: string | undefined, imageDataUrl?: string) => {
    // 当前界面不展示截图原图；保留参数兼容性但不把大图片放入渲染状态。
    void imageDataUrl;
    if (m === "ocr") {
      acceptTokens.value = false;
      resetMarkdownRender();
      mode.value = "ocr";
      questionText.value = text;
      editText.value = text;
      return;
    }
    if (m === "edit") {
      acceptTokens.value = false;
      resetMarkdownRender();
      mode.value = "edit";
      editText.value = text;
      // 自动聚焦输入框
      nextTick(() => editRef.value?.focus());
    } else {
      // view 模式：显示题目，并继续接收已经开始的 AI 流。
      acceptTokens.value = true;
      mode.value = "view";
      questionText.value = text;
      questionExpanded.value = false;
      if (!displayText.value) reset();
      start();
    }
  });
  dispose.push(rem1)
  const rem2 = window.aiApi.onToken((token: string) => {
    if (!acceptTokens.value) return;
    // 收到第一个 token 时自动切到 view 模式
    if (mode.value === "edit") mode.value = "view";
    push(token);
    answerParts.push(token);
    hasAnswer.value = true;
    autoScroll();
  });
  dispose.push(rem2)
  const rem3 = window.aiApi.onDone(() => {
    acceptTokens.value = false;
  });
  dispose.push(rem3)

  const rem4 = window.aiApi.onError((msg: string) => {
    stop();
    const errText = `\n\n[错误] ${msg}`;
    push(errText);
    answerParts.push(errText);
    hasAnswer.value = true;
    acceptTokens.value = false;
  });
  dispose.push(rem4)

  try {
    window.aiApi.floatReady();
  } catch (error) {
    showToast("悬浮窗初始化失败", "error");
    console.error("[Float] ready notification failed:", error);
  }
});
/** 编辑模式点击确认，启动 AI 搜题。 */
function handleConfirm(): void {
  startSearch(editText.value);
}
/** 查看模式重新编辑原文并发起一轮新的搜索。 */
function handleReSearch(): void {
  isEditingSource.value = false;
  startSearch(editText.value)
}
/** 使用 requestAnimationFrame 合并高频 token 带来的滚动更新。 */
function autoScroll(): void {
  if (scrollFrame !== null) return;
  scrollFrame = window.requestAnimationFrame(() => {
    scrollFrame = null;
    if (answerRef.value) {
      answerRef.value.scrollTop = answerRef.value.scrollHeight;
    }
  });
}

/**
 * 统一走主进程剪贴板桥。
 *
 * 直接使用 navigator.clipboard 可能受焦点、权限或窗口生命周期影响；
 * Electron 主进程 clipboard bridge 更适合这个无边框悬浮窗。
 */
async function copyText(text: string, successMessage: string): Promise<void> {
  if (!text) return;
  try {
    await window.clipboardApi.writeText(text);
    showToast(successMessage, "success");
  } catch {
    showToast("复制失败", "error");
  }
}

/** 复制完整 AI 答案，而不是只复制当前已经渲染到屏幕的片段。 */
async function handleCopy(): Promise<void> {
  await copyText(answerParts.join(""), "已复制");
}
/** 复制 OCR 原文。 */
async function handleCopyQuestion(): Promise<void> {
  await copyText(questionText.value, "原文已复制");
}
/** 停止当前 AI 流并清空打字机的待渲染队列。 */
function handleStop(): void {
  acceptTokens.value = false;
  stop();
  window.aiApi.stopStream();
}
/** 关闭悬浮窗，主进程会同步取消当前请求。 */
function handleClose(): void {
  window.floatApi.close();
}
/** 关闭悬浮窗并重新打开跨屏框选蒙层。 */
function handleContinue(): void {
  window.floatApi.continueSearch();
}
/** 进入原文编辑状态。 */
function handleEditSource(): void {
  editText.value = questionText.value;
  isEditingSource.value = true;
}
/** 放弃对原文的修改。 */
function handleCancelEditSource(): void {
  isEditingSource.value = false;
}

// =========================== 提取文字模式 ===========================

/** 复制 OCR 提取结果。 */
async function handleCopyOcrText(): Promise<void> {
  await copyText(editText.value, "复制成功");
}
onUnmounted(() => {
  // 卸载所有 IPC 监听器、定时器和打字机，避免窗口重建后收到旧消息。
  dispose.splice(0).forEach((dispose) => dispose());
  stop();
  if (markdownTimer !== null) clearTimeout(markdownTimer);
  if (scrollFrame !== null) window.cancelAnimationFrame(scrollFrame);
  markdownTimer = null;
  scrollFrame = null;
})
</script>

<style scoped>
.float-window {
  display: flex;
  flex-direction: column;
  height: 100vh;
  overflow: hidden;
  border: 1px solid #e7ebed;
  border-radius: var(--ui-window-radius);
  color: var(--ui-text);
  background: #ffffff;
  box-shadow:
    0 12px 32px rgba(19, 32, 43, 0.1),
    inset 0 1px 0 rgba(255, 255, 255, 0.96);
  font-family: var(--ui-font-body);
}

.title-bar {
  -webkit-app-region: drag;
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 40px;
  padding: 8px 10px 8px 14px;
  border-bottom: 1px solid var(--ui-border);
  background: #ffffff;
  flex-shrink: 0;
}

.title {
  color: var(--ui-text);
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.04em;
}

.title-actions {
  -webkit-app-region: no-drag;
  display: flex;
  gap: 4px;
}

.btn-continue,
.btn-close {
  display: grid;
  place-items: center;
  width: 28px;
  height: 24px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--ui-text-muted);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}

.btn-continue:hover {
  color: var(--ui-accent);
  background: var(--ui-accent-soft);
  border-color: var(--ui-accent-strong);
}

.btn-close:hover {
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
  border-color: #f0cbcb;
}

.btn-continue:active,
.btn-close:active,
.btn-confirm:active,
.actions button:active,
.source-head button:active,
.source-actions button:active,
.ocr-actions button:active {
  transform: translateY(1px);
}

.edit-area,
.ocr-area {
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
  gap: 10px;
  padding: 16px;
}

.edit-label,
.ocr-header span {
  color: var(--ui-text-muted);
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.03em;
}

.edit-input,
.source-input,
.ocr-textarea {
  width: 100%;
  border: 1px solid var(--ui-border-strong);
  border-radius: 6px;
  outline: none;
  resize: none;
  color: var(--ui-text);
  background: #ffffff;
  box-shadow: none;
  font-family: inherit;
  line-height: 1.6;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    box-shadow 0.16s ease;
}

.edit-input,
.ocr-textarea {
  flex: 1;
  min-height: 0;
  padding: 9px;
  font-size: 13px;
}

.source-input {
  display: block;
  height: 84px;
  margin: 6px 10px 0;
  width: calc(100% - 20px);
  padding: 7px;
  font-size: 12px;
  box-sizing: border-box;
}

.edit-input:hover,
.source-input:hover,
.ocr-textarea:hover {
  background: #ffffff;
  border-color: #cdd7d3;
}

.edit-input:focus,
.source-input:focus,
.ocr-textarea:focus {
  border-color: var(--ui-accent);
  box-shadow: var(--ui-focus);
}

.btn-confirm {
  min-height: 36px;
  margin-top: 0;
  border: 1px solid var(--ui-accent);
  border-radius: 6px;
  background: var(--ui-accent);
  color: #ffffff;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  box-shadow: none;
}

.btn-confirm:hover:not(:disabled) {
  background: var(--ui-accent-hover);
  border-color: var(--ui-accent-hover);
  box-shadow: none;
  transform: none;
}

.btn-confirm:disabled {
  opacity: 0.38;
  cursor: not-allowed;
}

.edit-hint {
  color: var(--ui-text-faint);
  font-size: 10px;
  text-align: center;
}

.source-panel,
.image-panel {
  flex-shrink: 0;
  border-bottom: 1px solid var(--ui-border);
  background: #fafbfc;
}

.source-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 5px 10px;
  border-bottom: 1px solid var(--ui-border);
}

.source-head span {
  flex: 1;
  color: var(--ui-text);
  font-size: 12px;
  font-weight: 700;
}

.source-head button,
.source-actions button,
.actions button,
.ocr-actions button {
  min-height: 26px;
  padding: 3px 9px;
  border: 1px solid var(--ui-border);
  border-radius: 5px;
  background: transparent;
  color: var(--ui-text-muted);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}

.source-head button:hover,
.source-actions button:hover,
.actions button:hover:not(:disabled),
.ocr-actions button:hover {
  border-color: var(--ui-accent-strong);
  background: var(--ui-accent-soft);
  color: var(--ui-accent);
  transform: none;
}

.source-head button:disabled,
.source-actions button:disabled,
.actions button:disabled {
  opacity: 0.38;
  cursor: not-allowed;
}

.source-text {
  max-height: 82px;
  padding: 7px 10px;
  overflow-y: auto;
  color: var(--ui-text-muted);
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

.source-actions,
.actions,
.ocr-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  padding: 7px 10px;
}

.answer {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 9px 10px;
  color: var(--ui-text);
  font-size: 13px;
  line-height: 1.68;
}

.plain-streaming {
  white-space: pre-wrap;
  word-break: break-word;
}

.answer::-webkit-scrollbar,
.source-text::-webkit-scrollbar,
.ocr-textarea::-webkit-scrollbar {
  width: 6px;
}

.answer::-webkit-scrollbar-thumb,
.source-text::-webkit-scrollbar-thumb,
.ocr-textarea::-webkit-scrollbar-thumb {
  background: #dfe5e8;
  border-radius: 999px;
}

.cursor {
  display: inline;
  color: var(--ui-accent);
  font-weight: 800;
  animation: blink 1s infinite;
}

@keyframes blink {
  0%,
  50% {
    opacity: 1;
  }

  51%,
  100% {
    opacity: 0;
  }
}

.actions {
  flex-shrink: 0;
  border-top: 1px solid var(--ui-border);
  background: #ffffff;
}

.image-body {
  max-height: 90px;
  padding: 6px 10px;
  overflow: hidden;
  cursor: pointer;
}

.image-body.expanded {
  max-height: 220px;
  overflow-y: auto;
}

.capture-image {
  display: block;
  width: 100%;
  max-height: 80px;
  object-fit: contain;
  border: 1px solid var(--ui-border);
  border-radius: 6px;
  background: #f7f9fa;
}

.image-body.expanded .capture-image {
  max-height: none;
}
</style>
