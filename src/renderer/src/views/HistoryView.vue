<template>
  <div class="history-view">
    <div class="view-header">
      <span class="view-kicker">SEARCH ARCHIVE</span>
      <span class="view-count">{{ list.length }} RECORDS</span>
    </div>
    <h2>搜题历史</h2>

    <div v-if="list.length === 0" class="empty">
      <p>暂无搜题记录</p>
      <p class="hint">按 <kbd>F2</kbd> 开始搜题</p>
    </div>

    <div v-else class="list">
      <div v-for="item in list" :key="item.id" class="item" :class="{ expanded: expandedId === item.id }"
        @click="expandedId = expandedId === item.id ? null : item.id">
        <div class="item-main">
          <div class="item-top">
            <div class="item-meta">
              <span class="item-time">{{ formatTime(item.createdAt) }}</span>
              <span class="item-provider">{{ formatProvider(item.provider) }}</span>
            </div>
          </div>
          <div class="item-q">{{ item.questionText }}</div>
        </div>
        <div class="item-side">
          <button class="item-delete" @click.stop="handleDelete(item.id)">
            ×
          </button>
          <button
            class="item-enter"
            title="再次搜索"
            @click.stop="handleReSearch(item)"
          >
            →
          </button>
        </div>
        <div v-if="expandedId === item.id" class="item-answer">
          <div class="answer-top">
            <span class="answer-label">答案</span>
          </div>
          <div class="item-a">
            {{ formatAnswer(item.answerText) || "暂无答案" }}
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
  if (!window.confirm("确定删除这条记录吗？")) return;

  await window.historyApi.delete(id);
  list.value = list.value.filter((item) => item.id !== id);
  showToast?.("记录已删除", "success");
}

//再次搜索
function handleReSearch(item: HistoryItem): void {
  window.aiApi.AIsolve(item.questionText);
}

//复制答案
async function handleCopyAnswer(answerText: string): Promise<void> {
  const text = formatAnswer(answerText);
  if (!text) return;

  try {
    await window.clipboardApi.writeText(text);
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

//模型名称
function formatProvider(provider: string): string {
  const names: Record<string, string> = {
    deepseek: "DeepSeek",
    qwen: "通义千问",
    zhipu: "智谱 GLM",
    gpt5: "GPT-5",
  };

  return names[provider] || provider || "未知模型";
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
.history-view {
  max-width: 920px;
}

.view-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}

.view-kicker,
.view-count {
  color: var(--ui-text-faint);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.14em;
}

.view-count {
  letter-spacing: 0.08em;
}

.history-view h2 {
  font-family: var(--ui-font-display);
  font-size: 29px;
  font-weight: 600;
  color: var(--ui-text);
  margin-bottom: 30px;
  letter-spacing: 0.02em;
}

.empty {
  display: flex;
  min-height: 210px;
  align-items: flex-start;
  justify-content: center;
  flex-direction: column;
  padding: 26px 0;
  border-top: 1px solid var(--ui-border);
  border-bottom: 1px solid var(--ui-border);
  border-radius: 0;
  color: var(--ui-text-faint);
  font-size: 14px;
  background: transparent;
}

.hint {
  font-size: 12px;
  margin-top: 4px;
}

kbd {
  background: #f3f5f6;
  border: 1px solid var(--ui-border-strong);
  border-radius: 5px;
  padding: 1px 5px;
  font-size: 11px;
  color: var(--ui-text-muted);
  box-shadow: none;
}

.list {
  display: flex;
  flex-direction: column;
  gap: 0;
  border-top: 1px solid var(--ui-border);
}

.item {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  column-gap: 14px;
  min-height: 78px;
  padding: 18px 4px 18px 18px;
  border: 0;
  border-bottom: 1px solid var(--ui-border);
  border-radius: 0;
  background: transparent;
  cursor: pointer;
  box-shadow: none;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    box-shadow 0.16s ease,
    transform 0.12s ease;
}

.item:hover {
  background: rgba(255, 255, 255, 0.56);
  border-color: var(--ui-border);
  box-shadow: none;
  transform: none;
}

.item.expanded {
  border-color: var(--ui-border);
  background: #ffffff;
}

.item::before {
  position: absolute;
  top: 22px;
  left: 0;
  width: 2px;
  height: 20px;
  border-radius: 999px;
  background: transparent;
  content: "";
}

.item:hover::before,
.item.expanded::before {
  background: var(--ui-accent);
}

.item-main {
  min-width: 0;
}

.item-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 7px;
}

.item-time {
  font-size: 10px;
  color: var(--ui-text-faint);
}

.item-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.item-provider {
  max-width: 90px;
  padding: 0;
  border: 0;
  border-radius: 0;
  color: var(--ui-accent);
  background: transparent;
  font-size: 10px;
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.item-side {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
  min-height: auto;
}

.item-enter,
.item-delete {
  width: 28px;
  height: 28px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  font-size: 14px;
  color: var(--ui-text-faint);
  cursor: pointer;
  line-height: 1;
}

.item-enter:hover {
  color: var(--ui-accent);
  background: var(--ui-accent-soft);
  border-color: var(--ui-accent-strong);
}

.item-enter:active,
.item-delete:active,
.answer-copy:active {
  transform: translateY(1px);
}

.item-delete:hover {
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
  border-color: #f3c9c9;
}

.item-q {
  font-size: 14px;
  color: var(--ui-text);
  line-height: 1.55;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.item.expanded .item-q {
  white-space: normal;
}

.item-answer {
  grid-column: 1 / -1;
  position: relative;
  margin-top: 14px;
  padding: 16px 66px 16px 0;
  border-top: 1px solid var(--ui-border);
  background: #fbfcfc;
}

.answer-top {
  display: flex;
  align-items: center;
  margin-bottom: 8px;
}

.answer-label {
  font-size: 11px;
  color: var(--ui-text-faint);
}

.answer-actions {
  position: absolute;
  right: 0;
  bottom: 16px;
}

.answer-copy {
  min-width: 44px;
  padding: 3px 8px;
  border: 1px solid var(--ui-border);
  border-radius: 5px;
  background: #f7f9fa;
  color: var(--ui-text-muted);
  font-size: 11px;
  cursor: pointer;
}

.answer-copy:hover {
  background: var(--ui-accent-soft);
  border-color: var(--ui-accent-strong);
  color: var(--ui-accent);
}

.item-a {
  max-height: 260px;
  overflow-y: auto;
  font-size: 13px;
  color: var(--ui-text);
  line-height: 1.72;
  word-break: break-word;
  white-space: pre-wrap;
  padding-right: 2px;
}

.item-a::-webkit-scrollbar {
  width: 5px;
}

.item-a::-webkit-scrollbar-thumb {
  background: #dfe5e8;
  border-radius: 999px;
}
</style>
