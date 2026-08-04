<template>
  <div class="history-view">
    <h2>搜题历史</h2>

    <div v-if="list.length === 0" class="empty">
      <p>暂无搜题记录</p>
      <p class="hint">按 <kbd>Alt+Shift+Q</kbd> 开始搜题</p>
    </div>

    <div v-else class="list">
      <div v-for="item in list" :key="item.id" class="item" :class="{ expanded: expandedId === item.id }"
        @click="expandedId = expandedId === item.id ? null : item.id">
        <div class="item-top">
          <span class="item-time">{{ formatTime(item.createdAt) }}</span>
          <button class="item-delete" @click.stop="handleDelete(item.id)">
            ×
          </button>
        </div>
        <div class="item-q">{{ item.questionText }}</div>
        <button
          class="item-enter"
          title="再次搜索"
          @click.stop="handleReSearch(item)"
        >
          →
        </button>
        <div v-if="expandedId === item.id" class="item-answer">
          <div class="answer-top">
            <span class="answer-label">答案</span>
          </div>
          <div class="item-a">
            {{ formatAnswer(item.answerText) }}
          </div>
          <div class="answer-actions">
            <button
              class="answer-copy"
              title="复制答案"
              @click.stop="handleCopyAnswer(item.answerText)"
            >
              复制
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted, inject } from "vue";
interface HistoryItem {
  id: number;
  questionText: string;
  answerText: string;
  provider: string;
  createdAt: string;
}

//取消监听的变量
let disposeHistoryUpdated: (() => void) | null = null;
const showToast = inject<
  (msg: string, type?: "info" | "success" | "error") => void
>("showToast");
const list = ref<HistoryItem[]>([]);
const expandedId = ref<number | null>(null);

async function refreshList(): Promise<void> {
  list.value = await window.historyApi.getList();
}

//删除
async function handleDelete(id: number): Promise<void> {
  await window.historyApi.delete(id);
  list.value = list.value.filter((item) => item.id !== id);
}

//再次搜索
function handleReSearch(item: HistoryItem): void {
  window.aiApi.AIsolve(item.questionText);
}

//复制答案
async function handleCopyAnswer(answerText: string): Promise<void> {
  if (!answerText.trim()) return;

  try {
    await navigator.clipboard.writeText(answerText);
    showToast?.("答案已复制", "success");
  } catch {
    showToast?.("复制失败", "error");
  }
}

function formatAnswer(answerText: string): string {
  return answerText
    .replace(/\r\n?/g, "\n")
    .replace(/\n(?:[ \t]*\n)+/g, "\n")
    .trim();
}

//时间
function formatTime(dateStr: string): string {
  const d = new Date(dateStr);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

onMounted(async () => {
  await refreshList();
  disposeHistoryUpdated = window.historyApi.update(() => {
    refreshList();
  });
});

onUnmounted(() => {
  disposeHistoryUpdated?.();
  disposeHistoryUpdated = null;
});
</script>

<style scoped>
.history-view h2 {
  font-size: 18px;
  font-weight: 600;
  color: #333;
  margin-bottom: 16px;
}

.empty {
  color: #adb5bd;
  font-size: 14px;
}

.hint {
  font-size: 12px;
  margin-top: 6px;
}

kbd {
  background: #e9ecef;
  border: 1px solid #ced4da;
  border-radius: 3px;
  padding: 1px 5px;
  font-size: 11px;
}

.list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.item {
  position: relative;
  min-height: 58px;
  padding: 2px 12px 8px 12px;
  border: 1px solid #e9ecef;
  border-radius: 4px;
  cursor: pointer;
}

.item:hover {
  background: #f8f9fa;
}

.item.expanded {
  border-color: #ced4da;
}

.item-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 2px;
}

.item-time {
  font-size: 11px;
  color: #adb5bd;
}

.item-enter,
.item-delete {
  width: 24px;
  height: 20px;
  border: none;
  background: none;
  font-size: 14px;
  color: #ced4da;
  cursor: pointer;
}

.item-enter {
  position: absolute;
  right:12px;
  top: 26px;
}

.item-enter:hover {
  color: #495057;
}

.item-delete:hover {
  color: #e74c3c;
}

.item-q {
  font-size: 13px;
  color: #495057;
  line-height: 1.5;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.item.expanded .item-q {
  white-space: normal;
}

.item-answer {
  position: relative;
  margin-top: 8px;
  padding: 8px 0 0px;
  border-top: 1px solid #f1f3f5;
}

.answer-top {
  display: flex;
  align-items: center;
  margin-bottom: 6px;
}

.answer-label {
  font-size: 11px;
  color: #adb5bd;
}

.answer-actions {
  position: absolute;
  right: 0;
  bottom: 0px;
}

.answer-copy {
  padding: 2px 8px;
  border: 1px solid #dee2e6;
  border-radius: 3px;
  background: #fff;
  color: #6c757d;
  font-size: 11px;
  cursor: pointer;
}

.answer-copy:hover {
  background: #f1f3f5;
  color: #495057;
}

.item-a {
  font-size: 13px;
  color: #333;
  line-height: 1.7;
  white-space: pre-wrap;
}
</style>
