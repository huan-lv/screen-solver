<template>
  <div class="history-view">
    <h2>搜题历史</h2>

    <div v-if="list.length === 0" class="empty">
      <p>暂无搜题记录</p>
      <p class="hint">按 <kbd>Alt+Shift+Q</kbd> 开始搜题</p>
    </div>

    <div v-else class="list">
      <div
        v-for="item in list"
        :key="item.id"
        class="item"
        :class="{ expanded: expandedId === item.id }"
        @click="expandedId = expandedId === item.id ? null : item.id"
      >
        <div class="item-top">
          <span class="item-time">{{ formatTime(item.createdAt) }}</span>
          <button class="item-delete" @click.stop="handleDelete(item.id)">
            ×
          </button>
        </div>
        <div class="item-q">{{ item.questionText }}</div>
        <div v-if="expandedId === item.id" class="item-a">
          {{ item.answerText }}
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from "vue";
interface HistoryItem {
  id: number;
  questionText: string;
  answerText: string;
  provider: string;
  createdAt: string;
}

const list = ref<HistoryItem[]>([]);
const expandedId = ref<number | null>(null);

/** 收到 OCR 文字 → 触发 AI 搜题（两阶段：先展示可编辑 → 用户确认后调 AI） */
function onOCRResult(data: { text: string; imageBuffer: ArrayBuffer }): void {
  window.aiApi.AIsolve(data.text);
}

async function refreshList(): Promise<void> {
  list.value = await window.historyApi.getList();
}

onMounted(async () => {
  await refreshList();

  // 每次挂载注册（Vue SPA 下可能反复挂载，但无需清理 — ipcRenderer.on 允许重复注册，
  // 回调每次都是同一个函数引用，语义上也不会导致 bug）
  window.aiApi.onOCRResult(onOCRResult);
  window.aiApi.onDone(() => refreshList());
});

async function handleDelete(id: number): Promise<void> {
  await window.historyApi.delete(id);
  list.value = list.value.filter((item) => item.id !== id);
}

function formatTime(dateStr: string): string {
  const d = new Date(dateStr);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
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
  padding: 8px 12px;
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
.item-delete {
  border: none;
  background: none;
  font-size: 14px;
  color: #ced4da;
  cursor: pointer;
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
.item-a {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid #f1f3f5;
  font-size: 13px;
  color: #333;
  line-height: 1.7;
  white-space: pre-wrap;
}
</style>
