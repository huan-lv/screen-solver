<template>
  <div class="settings-view">
    <div class="view-header">
      <span class="view-kicker">PREFERENCES</span>
    </div>
    <h2>设置</h2>
    <p class="current">
      当前模型：<strong>{{
        { deepseek: "DeepSeek", qwen: "通义千问", zhipu: "智谱 GLM",gpt5:"GPT-5" }[
          activeProvider
        ]
      }}</strong>
    </p>
    <div class="setting-group">
      <label>AI 模型</label>
      <select v-model="activeProvider" @change="handleChange">
        <option value="deepseek">DeepSeek</option>
        <option value="qwen">通义千问</option>
        <option value="zhipu">智谱 GLM</option>
        <option value="gpt5">GPT-5</option>
      </select>
      <p class="desc">框选搜题时使用的 AI 模型</p>
    </div>

    <div
      class="setting-group"
      :style="{ display: keyShow === false ? 'none' : 'block' }"
    >
      <label>
        {{
          {
            deepseek: "DeepSeek",
            qwen: "通义千问",
            zhipu: "智谱 GLM",
            gpt5:"GPT-5"
          }[activeProvider]
        }}
        API Key
      </label>
      <input v-model="apiKey" type="password" placeholder="sk-..." />
      <p class="desc">填入 Key 后点击保存即可生效</p>
    </div>

    <div class="open-btn">
      <input v-model="openBtn" type="checkbox" />
      <p>开机自启动</p>
    </div>

    <button class="btn-save" @click="handleSave">保存设置</button>
  </div>
</template>

<script setup lang="ts">
import { ref, inject, onMounted } from "vue";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const showToast = inject<(...args: any[]) => void>("showToast")!;

const activeProvider = ref("deepseek");
const apiKey = ref("");
const openBtn = ref(false);

onMounted(async () => {
  const config = await window.settingsApi.get();
  activeProvider.value = config.providerId;
  openBtn.value = await window.settingsApi.getAutoLaunchStatus();
});

async function handleSave(): Promise<void> {
  const keys: Record<string, string> = {};
  keys[activeProvider.value] = apiKey.value.trim();
  if (apiKey.value.trim() === "") {
    if (keyShow.value) {
      showToast("请填写key值", "error");
      return;
    }
  }
  try {
    await window.settingsApi.update(activeProvider.value, keys);
    window.settingsApi.setAutoLaunch(openBtn.value);
    showToast("设置已保存", "success");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } catch (err: any) {
    showToast("保存失败: " + err.message, "error");
  }
}
let keyShow = ref(false);
function handleChange(): void {
  keyShow.value = true;
}
</script>

<style scoped>
.settings-view {
  max-width: 680px;
}

.view-header {
  margin-bottom: 6px;
}

.view-kicker {
  color: var(--ui-text-faint);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.14em;
}

.settings-view h2 {
  font-family: var(--ui-font-display);
  font-size: 29px;
  font-weight: 600;
  margin-bottom: 12px;
  color: var(--ui-text);
  letter-spacing: 0.02em;
}

.setting-group {
  display: grid;
  grid-template-columns: 148px minmax(0, 1fr);
  column-gap: 24px;
  margin: 0;
  padding: 19px 0;
  border: 0;
  border-top: 1px solid var(--ui-border);
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

.setting-group label {
  grid-column: 1;
  grid-row: 1;
  font-size: 13px;
  font-weight: 700;
  color: var(--ui-text);
  margin: 9px 0 0;
}

.setting-group select,
.setting-group input {
  width: 100%;
  grid-column: 2;
  grid-row: 1;
  height: 36px;
  padding: 7px 10px;
  border: 1px solid var(--ui-border-strong);
  border-radius: 6px;
  font-size: 13px;
  background: #ffffff;
  color: var(--ui-text);
  outline: none;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    box-shadow 0.16s ease;
}

.setting-group select:hover,
.setting-group input:hover {
  background: #ffffff;
  border-color: var(--ui-accent-strong);
}

.setting-group select:focus,
.setting-group input:focus {
  border-color: var(--ui-accent);
  box-shadow: var(--ui-focus);
}

.setting-group select option {
  background: #ffffff;
  color: var(--ui-text);
}

.desc {
  grid-column: 2;
  font-size: 11px;
  color: var(--ui-text-faint);
  margin-top: 6px;
}

.open-btn {
  font-size: 13px;
  margin: 0;
  min-height: 64px;
  padding: 19px 0;
  border: 0;
  border-top: 1px solid var(--ui-border);
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--ui-text-muted);
}

.open-btn input {
  width: 16px;
  height: 16px;
  accent-color: var(--ui-accent);
}

.btn-save {
  min-width: 112px;
  min-height: 36px;
  margin-top: 22px;
  padding: 7px 17px;
  border: 1px solid var(--ui-accent);
  border-radius: 6px;
  background: var(--ui-accent);
  color: #ffffff;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  box-shadow: none;
}

.btn-save:hover {
  background: var(--ui-accent-hover);
  border-color: var(--ui-accent-hover);
  box-shadow: none;
  transform: none;
}

.btn-save:active {
  transform: translateY(0);
  box-shadow: none;
}

.current {
  font-size: 13px;
  color: var(--ui-text-muted);
  margin: 0 0 22px;
}

.current strong {
  color: var(--ui-accent);
  font-weight: 700;
}
</style>
