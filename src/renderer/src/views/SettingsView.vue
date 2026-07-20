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
  max-width: 420px;
}
.settings-view h2 {
  font-size: 18px;
  font-weight: 600;
  margin-bottom: 20px;
  color: #333;
}
.setting-group {
  margin-bottom: 16px;
}
.setting-group label {
  display: block;
  font-size: 13px;
  font-weight: 600;
  color: #555;
  margin-bottom: 4px;
}
.setting-group select,
.setting-group input {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid #ced4da;
  border-radius: 4px;
  font-size: 13px;
  background: #fff;
  color: #333;
  outline: none;
}
.setting-group select:focus,
.setting-group input:focus {
  border-color: #6c757d;
}
.desc {
  font-size: 11px;
  color: #adb5bd;
  margin-top: 2px;
}
.open-btn {
  font-size: 13px;
  margin-bottom: 10px;
  display: flex;
  align-items: center;
  gap: 10px;
}
.btn-save {
  padding: 8px 24px;
  border: none;
  border-radius: 4px;
  background: #495057;
  color: #fff;
  font-size: 13px;
  cursor: pointer;
}
.btn-save:hover {
  background: #343a40;
}
.current {
  font-size: 13px;
  color: #495057;
  margin-bottom: 16px;
}
.current strong {
  color: #212529;
}
</style>
