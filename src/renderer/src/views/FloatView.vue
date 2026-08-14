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
        <div class="markdown-body" v-html="renderedMarkdown" />
        <span v-if="isStreaming" class="cursor">|</span>
      </div>

      <div class="actions">
        <button :disabled="!fullAnswer" @click="handleCopy">复制答案</button>
        <button v-if="isStreaming" @click="handleStop">停止</button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, onMounted, inject, onUnmounted } from "vue";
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
} = useTypewriter();

const mode = ref<"edit" | "view" | "ocr">("edit");
const questionText = ref("");
const questionExpanded = ref(false);
const fullAnswer = ref("");
const editText = ref("");
const editRef = ref<HTMLTextAreaElement | null>(null);
const answerRef = ref<HTMLElement | null>(null);
//原文展开
const isEditingSource = ref(false)

//
function startSearch(text: string): void {
  if (!text) return;
  // 进入查看模式
  mode.value = "view";
  questionText.value = text;
  questionExpanded.value = false;
  fullAnswer.value = "";
  reset();
  start();
  // 发 IPC：用编辑后的文字开始 AI
  window.floatApi.confirmSolve(text);
}
//
const dispose: Array<() => void> = []
onMounted(() => {
  // 接收 OCR 文字（编辑模式）
  const rem1 = window.aiApi.onFloatQuestion((text: string, m: string | undefined, imageDataUrl?: string) => {
    // console.log(imageDataUrl, '图片url')
    void imageDataUrl;
    if (m === "ocr") {
      mode.value = "ocr";
      questionText.value = text;
      editText.value = text;
      return;
    }
    if (m === "edit") {
      mode.value = "edit";
      editText.value = text;
      // 自动聚焦输入框
      nextTick(() => editRef.value?.focus());
    } else {
      // view 模式：显示题目 + 之前已开始 AI 流
      mode.value = "view";
      questionText.value = text;
      questionExpanded.value = false;
      if (!displayText.value) reset();
      start();
    }
  });
  dispose.push(rem1)
  const rem2 = window.aiApi.onToken((token: string) => {
    // 收到第一个 token 时自动切到 view 模式
    if (mode.value === "edit") mode.value = "view";
    push(token);
    fullAnswer.value += token;
    autoScroll();
  });
  dispose.push(rem2)
  const rem3 = window.aiApi.onDone(() => { });
  dispose.push(rem3)

  const rem4 = window.aiApi.onError((msg: string) => {
    const errText = `\n\n[错误] ${msg}`;
    push(errText);
    fullAnswer.value += errText;
  });
  dispose.push(rem4)

  window.aiApi.floatReady();
});
//确认搜索
function handleConfirm(): void {
  startSearch(editText.value);
}
//重新搜索
function handleReSearch(): void {
  isEditingSource.value = false;
  startSearch(editText.value)
}
const renderedMarkdown = computed(() =>
  displayText.value ? (marked(displayText.value) as string) : "",
);

function autoScroll(): void {
  nextTick(() => {
    if (answerRef.value)
      answerRef.value.scrollTop = answerRef.value.scrollHeight;
  });
}
//复制答案
function handleCopy(): void {
  navigator.clipboard.writeText(fullAnswer.value);
  showToast("已复制", "success");
}
//复制原文
function handleCopyQuestion(): void {
  navigator.clipboard.writeText(questionText.value);
  showToast("原文已复制", "success");
}
function handleStop(): void {
  window.aiApi.stopStream();
}
function handleClose(): void {
  window.floatApi.close();
}
function handleContinue(): void {
  window.floatApi.continueSearch();
}
//编辑ocr原文
function handleEditSource(): void {
  editText.value = questionText.value;
  isEditingSource.value = true;
}
//取消编辑
function handleCancelEditSource(): void {
  isEditingSource.value = false;
}

//===========提字功能
function handleCopyOcrText() {
  navigator.clipboard.writeText(editText.value);
  showToast("复制成功", "success")
}
onUnmounted(() => {
  //卸载监听
  dispose.splice(0).forEach((dispose) => dispose());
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
