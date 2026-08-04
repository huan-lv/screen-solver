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

    <!-- 查看模式：题目只读 + AI 回答 -->
    <template v-else>
      <div v-if="questionText" class="question" @click="questionExpanded = !questionExpanded">
        <span class="q-label">题目</span>
        <span class="q-text">{{
          questionExpanded ? questionText : questionText.slice(0, 50) + "..."
        }}</span>
      </div>

      <div ref="answerRef" class="answer">
        <!-- eslint-disable-next-line vue/no-v-html -->
        <div class="markdown-body" v-html="renderedMarkdown" />
        <span v-if="isStreaming" class="cursor">|</span>
      </div>

      <div class="actions">
        <button :disabled="!fullAnswer" @click="handleCopy">复制</button>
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

const mode = ref<"edit" | "view">("edit");
const questionText = ref("");
const questionExpanded = ref(false);
const fullAnswer = ref("");
const editText = ref("");
const editRef = ref<HTMLTextAreaElement | null>(null);
const answerRef = ref<HTMLElement | null>(null);

//
const dispose: Array<() => void> = []
onMounted(() => {
  // 接收 OCR 文字（编辑模式）
  const rem1 = window.aiApi.onFloatQuestion((text: string, m: string | undefined) => {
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

function handleConfirm(): void {
  const text = editText.value.trim();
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

const renderedMarkdown = computed(() =>
  displayText.value ? (marked(displayText.value) as string) : "",
);

function autoScroll(): void {
  nextTick(() => {
    if (answerRef.value)
      answerRef.value.scrollTop = answerRef.value.scrollHeight;
  });
}

function handleCopy(): void {
  navigator.clipboard.writeText(fullAnswer.value);
  showToast("已复制", "success");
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
</style>
