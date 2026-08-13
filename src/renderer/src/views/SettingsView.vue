<template>
  <div class="settings-view">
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
  max-width: 520px;
}

.settings-view h2 {
  font-size: 17px;
  font-weight: 700;
  margin-bottom: 10px;
  color: var(--ui-text);
}

.setting-group {
  margin-bottom: 10px;
  padding: 10px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-surface);
  box-shadow: var(--ui-shadow-soft);
  backdrop-filter: blur(18px);
}

.setting-group label {
  display: block;
  font-size: 13px;
  font-weight: 700;
  color: var(--ui-text);
  margin-bottom: 6px;
}

.setting-group select,
.setting-group input {
  width: 100%;
  height: 34px;
  padding: 7px 10px;
  border: 1px solid var(--ui-border-strong);
  border-radius: 7px;
  font-size: 13px;
  background: rgba(255, 255, 255, 0.07);
  color: var(--ui-text);
  outline: none;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    box-shadow 0.16s ease;
}

.setting-group select:hover,
.setting-group input:hover {
  background: rgba(255, 255, 255, 0.1);
  border-color: var(--ui-accent-strong);
}

.setting-group select:focus,
.setting-group input:focus {
  border-color: rgba(214, 222, 234, 0.44);
  box-shadow: var(--ui-focus);
}

.setting-group select option {
  background: #111821;
  color: var(--ui-text);
}

.desc {
  font-size: 11px;
  color: var(--ui-text-faint);
  margin-top: 5px;
}

.open-btn {
  font-size: 13px;
  margin-bottom: 10px;
  min-height: 34px;
  padding: 7px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-surface);
  box-shadow: var(--ui-shadow-soft);
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--ui-text-muted);
  backdrop-filter: blur(18px);
}

.open-btn input {
  width: 15px;
  height: 15px;
  accent-color: var(--ui-accent);
}

.btn-save {
  min-width: 104px;
  min-height: 34px;
  padding: 7px 18px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.13);
  color: var(--ui-text);
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.22);
}

.btn-save:hover {
  background: rgba(255, 255, 255, 0.18);
  border-color: rgba(255, 255, 255, 0.26);
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.28);
  transform: translateY(-1px);
}

.btn-save:active {
  transform: translateY(0);
  box-shadow: 0 4px 10px rgba(61, 111, 216, 0.16);
}

.current {
  font-size: 13px;
  color: var(--ui-text-muted);
  margin-bottom: 10px;
}

.current strong {
  color: var(--ui-accent);
  font-weight: 700;
}
</style>
