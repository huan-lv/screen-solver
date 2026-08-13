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
      <textarea v-model="editText" class="ocr-textarea" />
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

        <textarea v-if="isEditingSource" v-model="editText" class="source-input" />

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
  background: #fafafa;
  font-family: -apple-system, BlinkMacSystemFont, "Microsoft YaHei", sans-serif;
  color: #333;
}

.title-bar {
  -webkit-app-region: drag;
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 6px 10px;
  background: #e9ecef;
  border-bottom: 1px solid #dee2e6;
  flex-shrink: 0;
}

.title {
  font-size: 12px;
  font-weight: 600;
  color: #495057;
}

.title-actions {
  -webkit-app-region: no-drag;
  display: flex;
  gap: 2px;
}

.btn-continue,
.btn-close {
  border: none;
  background: none;
  font-size: 16px;
  cursor: pointer;
  color: #6c757d;
  padding: 0 6px;
}

.btn-continue:hover {
  color: #212529;
}

.btn-close:hover {
  color: #e74c3c;
}

/* 编辑模式 */
.edit-area {
  flex: 1;
  display: flex;
  flex-direction: column;
  padding: 8px 12px;
}

.edit-label {
  font-size: 12px;
  color: #6c757d;
  margin-bottom: 6px;
}

.edit-input {
  flex: 1;
  padding: 8px;
  border: 1px solid #ced4da;
  border-radius: 4px;
  font-size: 13px;
  resize: none;
  outline: none;
  font-family: inherit;
  line-height: 1.6;
  min-height: 100px;
}

.edit-input:focus {
  border-color: #6c757d;
}

.btn-confirm {
  margin-top: 8px;
  padding: 8px 0;
  border: none;
  border-radius: 4px;
  background: #495057;
  color: #fff;
  font-size: 13px;
  cursor: pointer;
}

.btn-confirm:hover {
  background: #343a40;
}

.btn-confirm:disabled {
  opacity: 0.3;
  cursor: not-allowed;
}

.edit-hint {
  font-size: 10px;
  color: #adb5bd;
  margin-top: 4px;
  text-align: center;
}

/* 查看模式 */
.question {
  padding: 6px 12px;
  font-size: 12px;
  color: #6c757d;
  cursor: pointer;
  background: #fff;
  border-bottom: 1px solid #eee;
  flex-shrink: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.q-label {
  font-weight: 600;
  margin-right: 6px;
  color: #adb5bd;
}

.q-text {
  color: #495057;
}

.answer {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 8px 12px;
  font-size: 14px;
  line-height: 1.7;
}


.answer::-webkit-scrollbar {
  width: 4px;
}

.answer::-webkit-scrollbar-thumb {
  background: #ccc;
  border-radius: 2px;
}

.cursor {
  display: inline;
  animation: blink 1s infinite;
  color: #495057;
  font-weight: bold;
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
  display: flex;
  gap: 6px;
  padding: 6px 12px;
  border-top: 1px solid #eee;
  background: #fff;
  flex-shrink: 0;
}

.actions button {
  padding: 4px 14px;
  border: 1px solid #ced4da;
  border-radius: 4px;
  background: #fff;
  font-size: 12px;
  cursor: pointer;
  color: #495057;
}

.actions button:hover:not(:disabled) {
  background: #e9ecef;
  border-color: #adb5bd;
}

.actions button:disabled {
  opacity: 0.3;
  cursor: not-allowed;
}

.source-panel {
  flex-shrink: 0;
  background: #fff;
  border-bottom: 1px solid #eee;
}

.source-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-bottom: 1px solid #f1f3f5;
}

.source-head span {
  flex: 1;
  font-size: 12px;
  font-weight: 600;
  color: #495057;
}

.source-head button,
.source-actions button {
  padding: 3px 8px;
  border: 1px solid #ced4da;
  border-radius: 4px;
  background: #fff;
  color: #495057;
  font-size: 11px;
  cursor: pointer;
}

.source-head button:hover,
.source-actions button:hover {
  background: #e9ecef;
  border-color: #adb5bd;
}

.source-head button:disabled,
.source-actions button:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.source-text {
  max-height: 86px;
  padding: 6px 12px;
  overflow-y: auto;
  color: #495057;
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

.source-input {
  display: block;
  width: calc(100% - 24px);
  height: 86px;
  margin: 6px 12px 0;
  padding: 6px;
  border: 1px solid #ced4da;
  border-radius: 4px;
  outline: none;
  resize: none;
  color: #333;
  background: #fff;
  font-family: inherit;
  font-size: 12px;
  line-height: 1.6;
  box-sizing: border-box;
}

.source-input:focus {
  border-color: #6c757d;
}

.source-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  padding: 6px 12px;
}

.image-panel {
  flex-shrink: 0;
  border-bottom: 1px solid #eee;
  background: #fff;
}

.image-body {
  padding: 6px 10px;
  max-height: 90px;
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
  border: 1px solid #e9ecef;
  border-radius: 4px;
  background: #f8f9fa;
}

.image-body.expanded .capture-image {
  max-height: none;
}

/* UI refresh overrides */
.float-window {
  overflow: hidden;
  background: rgba(247, 249, 250, 0.92);
  color: var(--ui-text);
  backdrop-filter: blur(16px);
}

.title-bar {
  min-height: 34px;
  padding: 6px 8px 6px 11px;
  border-bottom: 1px solid var(--ui-border);
  background: rgba(255, 255, 255, 0.66);
}

.title {
  color: var(--ui-text);
  font-size: 12px;
  font-weight: 700;
}

.title-actions {
  gap: 4px;
}

.btn-continue,
.btn-close {
  display: grid;
  place-items: center;
  width: 26px;
  height: 24px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--ui-text-muted);
  line-height: 1;
}

.btn-continue:hover {
  color: var(--ui-accent);
  background: var(--ui-accent-soft);
  border-color: rgba(61, 111, 216, 0.15);
}

.btn-close:hover {
  color: var(--ui-danger);
  background: rgba(216, 79, 79, 0.09);
  border-color: rgba(216, 79, 79, 0.16);
}

.btn-continue:active,
.btn-close:active,
.btn-confirm:active,
.actions button:active,
.source-head button:active,
.source-actions button:active,
.ocr-header button:active,
.ocr-actions button:active {
  transform: translateY(1px);
}

.edit-area {
  padding: 9px 10px 8px;
}

.edit-label {
  margin-bottom: 5px;
  color: var(--ui-text-muted);
  font-weight: 600;
}

.edit-input,
.source-input,
.ocr-textarea {
  border: 1px solid var(--ui-border-strong);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.72);
  color: var(--ui-text);
  box-shadow: inset 0 1px 2px rgba(20, 28, 38, 0.03);
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    box-shadow 0.16s ease;
}

.edit-input:hover,
.source-input:hover,
.ocr-textarea:hover {
  background: rgba(255, 255, 255, 0.9);
  border-color: rgba(61, 111, 216, 0.24);
}

.edit-input:focus,
.source-input:focus,
.ocr-textarea:focus {
  border-color: rgba(61, 111, 216, 0.52);
  box-shadow: var(--ui-focus);
}

.btn-confirm {
  min-height: 34px;
  margin-top: 8px;
  border: 1px solid rgba(61, 111, 216, 0.2);
  border-radius: 8px;
  background: var(--ui-accent);
  color: #fff;
  font-weight: 700;
  box-shadow: 0 6px 14px rgba(61, 111, 216, 0.16);
}

.btn-confirm:hover:not(:disabled) {
  background: var(--ui-accent-hover);
  box-shadow: 0 8px 18px rgba(61, 111, 216, 0.22);
  transform: translateY(-1px);
}

.btn-confirm:disabled {
  opacity: 0.42;
}

.edit-hint {
  margin-top: 5px;
  color: var(--ui-text-faint);
}

.source-panel,
.image-panel {
  border-bottom: 1px solid var(--ui-border);
  background: rgba(255, 255, 255, 0.62);
  backdrop-filter: blur(10px);
}

.source-head {
  min-height: 32px;
  padding: 5px 10px;
  border-bottom: 1px solid var(--ui-border);
}

.source-head span {
  color: var(--ui-text);
  font-weight: 700;
}

.source-head button,
.source-actions button,
.actions button,
.ocr-header button,
.ocr-actions button {
  min-height: 26px;
  padding: 3px 9px;
  border: 1px solid var(--ui-border);
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.58);
  color: var(--ui-text-muted);
  font-weight: 600;
}

.source-head button:hover,
.source-actions button:hover,
.actions button:hover:not(:disabled),
.ocr-header button:hover,
.ocr-actions button:hover {
  border-color: rgba(61, 111, 216, 0.16);
  background: var(--ui-accent-soft);
  color: var(--ui-accent);
  transform: translateY(-1px);
}

.source-head button:disabled,
.source-actions button:disabled,
.actions button:disabled {
  opacity: 0.38;
}

.source-text {
  max-height: 82px;
  padding: 6px 10px;
  color: var(--ui-text-muted);
}

.source-input {
  width: calc(100% - 20px);
  height: 82px;
  margin: 6px 10px 0;
}

.source-actions {
  padding: 6px 10px;
}

.answer {
  padding: 8px 10px;
  color: var(--ui-text);
  font-size: 13px;
  line-height: 1.68;
}

.answer::-webkit-scrollbar {
  width: 6px;
}

.answer::-webkit-scrollbar-thumb {
  background: rgba(93, 105, 117, 0.28);
  border-radius: 999px;
}

.actions {
  gap: 6px;
  padding: 7px 10px;
  border-top: 1px solid var(--ui-border);
  background: rgba(255, 255, 255, 0.66);
}

.cursor {
  color: var(--ui-accent);
}

.ocr-area {
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
  gap: 8px;
  padding: 9px 10px 8px;
}

.ocr-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 28px;
}

.ocr-header span {
  color: var(--ui-text);
  font-size: 13px;
  font-weight: 700;
}

.ocr-textarea {
  flex: 1;
  min-height: 0;
  padding: 8px;
  resize: none;
  outline: none;
  font-family: inherit;
  font-size: 13px;
  line-height: 1.6;
}

.ocr-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}
</style>
