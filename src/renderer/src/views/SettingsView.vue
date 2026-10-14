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
      <input
        v-model="apiKey"
        type="password"
        placeholder="sk-..."
        :disabled="clearApiKey"
      />
      <p class="desc">填入 Key 后点击保存即可生效</p>
      <p v-if="!secureStorageAvailable" class="desc warning">
        当前系统安全存储不可用，Key 只会保存在本次运行内存中
      </p>
      <label class="clear-control">
        <input v-model="clearApiKey" type="checkbox" />
        <span>清除当前模型已保存的 API Key（保存时生效）</span>
      </label>
    </div>

    <div v-if="activeProvider === 'gpt5'" class="setting-group">
      <label>服务地址</label>
      <input v-model="baseURL" type="url" placeholder="http://127.0.0.1:3000/v1" />
      <p class="desc">GPT-5 兼容 OpenAI 接口的地址；局域网 HTTP 需要改用 HTTPS</p>
    </div>

    <div class="setting-group">
      <label>百度 OCR API Key</label>
      <input
        v-model="baiduApiKey"
        type="password"
        placeholder="可选，用于截图文字识别"
        :disabled="clearBaiduApiKey"
      />
      <p class="desc">安装包不会携带开发机 OCR 密钥；可在此填写自己的百度 OCR 凭据</p>
      <label class="clear-control">
        <input v-model="clearBaiduApiKey" type="checkbox" />
        <span>清除已保存的百度 API Key（保存时生效）</span>
      </label>
    </div>

    <div class="setting-group">
      <label>百度 OCR Secret Key</label>
      <input
        v-model="baiduSecretKey"
        type="password"
        placeholder="可选，用于截图文字识别"
        :disabled="clearBaiduSecretKey"
      />
      <p class="desc">留空表示保留已保存的凭据</p>
      <label class="clear-control">
        <input v-model="clearBaiduSecretKey" type="checkbox" />
        <span>清除已保存的百度 Secret Key（保存时生效）</span>
      </label>
    </div>

    <div class="open-btn">
      <input v-model="openBtn" type="checkbox" :disabled="!autoLaunchSupported" />
      <p>
        开机自启动
        <span v-if="!autoLaunchSupported" class="unsupported">（当前平台不支持）</span>
      </p>
    </div>

    <button class="btn-save" :disabled="isSaving || !isReady" @click="handleSave">
      {{ !isReady ? "读取中…" : isSaving ? "保存中…" : "保存设置" }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { ref, inject, onMounted } from "vue";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const showToast = inject<(...args: any[]) => void>("showToast")!;

const activeProvider = ref("deepseek");
const apiKey = ref("");
const baseURL = ref("");
const baseURLs = ref<Record<string, string>>({});
const baiduApiKey = ref("");
const baiduSecretKey = ref("");
const clearApiKey = ref(false);
const clearBaiduApiKey = ref(false);
const clearBaiduSecretKey = ref(false);
const openBtn = ref(false);
const autoLaunchSupported = ref(true);
const secureStorageAvailable = ref(true);
const isSaving = ref(false);
const isReady = ref(false);
const GPT5_DEFAULT_URL = "http://127.0.0.1:3000/v1";

/** 初始化设置页，读取当前模型、endpoint、安全存储能力和开机自启状态。 */
onMounted(async () => {
  try {
    const config = await window.settingsApi.get();
    activeProvider.value = config.providerId;
    baseURLs.value = { ...config.baseURLs };
    baseURL.value =
      config.baseURL ||
      (config.providerId === "gpt5" ? GPT5_DEFAULT_URL : "");
    secureStorageAvailable.value = config.secureStorageAvailable;
    autoLaunchSupported.value = config.autoLaunchSupported;
    openBtn.value = await window.settingsApi.getAutoLaunchStatus();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    showToast("读取设置失败: " + message, "error");
  } finally {
    isReady.value = true;
  }
});

/**
 * 保存设置。
 *
 * 空的 AI Key 默认表示“保留已有值”，只有勾选清除才会删除；百度 OCR
 * 两个凭据则可以分别更新。主进程会再次校验并负责安全存储，renderer
 * 只负责收集表单和展示结果。
 */
async function handleSave(): Promise<void> {
  if (isSaving.value || !isReady.value) return;
  isSaving.value = true;
  const keys: Record<string, string> = {};
  const normalizedApiKey = apiKey.value.trim();
  if (clearApiKey.value) {
    keys[activeProvider.value] = "";
  } else if (normalizedApiKey) {
    keys[activeProvider.value] = normalizedApiKey;
  } else {
    showToast("未填写 AI Key，将保留已有值", "info");
  }
  const normalizedBaiduApiKey = baiduApiKey.value.trim();
  const normalizedBaiduSecretKey = baiduSecretKey.value.trim();
  const hasBaiduUpdate =
    clearBaiduApiKey.value ||
    clearBaiduSecretKey.value ||
    Boolean(normalizedBaiduApiKey || normalizedBaiduSecretKey);
  const baiduUpdate = hasBaiduUpdate
    ? {
        ...(clearBaiduApiKey.value
          ? { apiKey: "" }
          : normalizedBaiduApiKey
            ? { apiKey: normalizedBaiduApiKey }
            : {}),
        ...(clearBaiduSecretKey.value
          ? { secretKey: "" }
          : normalizedBaiduSecretKey
            ? { secretKey: normalizedBaiduSecretKey }
            : {}),
      }
    : undefined;
  const clearingCredential =
    clearApiKey.value || clearBaiduApiKey.value || clearBaiduSecretKey.value;
  if (
    clearingCredential &&
    !window.confirm("确定清除选中的凭据吗？清除后需要重新填写才能使用。")
  ) {
    isSaving.value = false;
    return;
  }
  try {
    await window.settingsApi.update(
      activeProvider.value,
      keys,
      activeProvider.value === "gpt5" ? baseURL.value.trim() : undefined,
      baiduUpdate,
    );
    if (activeProvider.value === "gpt5") {
      const normalizedBaseURL = baseURL.value.trim();
      baseURL.value = normalizedBaseURL || GPT5_DEFAULT_URL;
      baseURLs.value.gpt5 = baseURL.value;
    }
    const desiredAutoLaunch = openBtn.value;
    const actualAutoLaunch = await window.settingsApi.setAutoLaunch(
      desiredAutoLaunch,
    );
    // 主进程返回操作系统实际状态。开关失败时回滚复选框，避免界面显示
    // 一个实际上没有生效的状态；AI 设置本身仍然已经保存。
    if (autoLaunchSupported.value && actualAutoLaunch !== desiredAutoLaunch) {
      openBtn.value = actualAutoLaunch;
      showToast("AI 设置已保存，但开机自启设置失败，已恢复实际状态", "error");
      return;
    }
    clearApiKey.value = false;
    clearBaiduApiKey.value = false;
    clearBaiduSecretKey.value = false;
    showToast(
      secureStorageAvailable.value
        ? "设置已保存"
        : "设置已保存，但凭据仅在本次运行有效",
      secureStorageAvailable.value ? "success" : "info",
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } catch (err: any) {
    showToast("保存失败: " + err.message, "error");
  } finally {
    isSaving.value = false;
  }
}
/** 切换模型时清空当前输入框，并恢复该模型保存的 endpoint。 */
function handleChange(): void {
  apiKey.value = "";
  // 清除标记只属于当前选中的模型，切换模型时不能把删除操作带过去。
  clearApiKey.value = false;
  baseURL.value =
    baseURLs.value[activeProvider.value] ||
    (activeProvider.value === "gpt5" ? GPT5_DEFAULT_URL : "");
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

/* 字段标题固定在左列第一行，避免影响右列的复选框说明标签。 */
.setting-group > label:not(.clear-control) {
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

/* 清除凭据属于表单内容，必须独占右列的后续行，不能和字段标题重叠。 */
.setting-group > .clear-control {
  grid-column: 2;
  grid-row: auto;
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 8px 0 0;
  color: var(--ui-text-muted);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
}

.clear-control input {
  width: 14px;
  height: 14px;
  accent-color: var(--ui-danger);
  cursor: pointer;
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

.unsupported {
  color: var(--ui-text-faint);
  font-size: 11px;
}

.warning {
  color: var(--ui-danger);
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

.btn-save:disabled {
  opacity: 0.55;
  cursor: wait;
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
