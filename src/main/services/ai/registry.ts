/**
 * AI 模型配置注册表
 *
 * 数据源优先级：用户设置页动态配置 > .env 文件 > 默认值
 * 用户在设置页修改 API Key / 模型后，调用 updateConfig() 更新内存缓存，即时生效
 */
import { app } from "electron";
export interface Provider {
  id: string;
  name: string;
  apiKey: string;
  baseURL: string;
  model: string;
}

// 供应商模板（不含 apiKey，运行时动态注入）
const PROVIDER_TEMPLATES: Record<string, Omit<Provider, "apiKey">> = {
  deepseek: {
    id: "deepseek",
    name: "DeepSeek",
    baseURL: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
  },
  qwen: {
    id: "qwen",
    name: "通义千问",
    baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
  },
  zhipu: {
    id: "zhipu",
    name: "智谱 GLM",
    baseURL: "https://open.bigmodel.cn/api/paas/v4",
    model: "glm-4-flash", // 免费模型，或换 glm-4-plus
  },
  gpt5: {
    id: "gpt5",
    name: "GPT-5",
    baseURL: "http://192.168.1.7:3000/v1",
    model: "gpt-5.5",
  },
};

// 用户设置页动态配置（内存级，重启丢失，需配合 .env 持久化）
let dynamicKeys: Record<string, string> = {};
let dynamicProvider: string = "";

function getEnv(key: string): string {
  const e = process["env"] as Record<string, string | undefined>;
  return e[key] || "";
}

/** 获取指定供应商的配置（动态 > .env） */
export function getProvider(id: string): Provider {
  const template = PROVIDER_TEMPLATES[id];
  if (!template) throw new Error(`未知模型: ${id}`);
  const apiKey = dynamicKeys[id] || getEnv(`${id.toUpperCase()}_API_KEY`);
  return { ...template, apiKey };
}

/** 获取当前激活的模型 ID */
export function getActiveProviderId(): string {
  return dynamicProvider || getEnv("ACTIVE_PROVIDER") || "deepseek";
}

import { readFileSync, writeFileSync, existsSync } from "fs";
import { join } from "path";

/** 写入 .env 文件，持久化（重启不丢） */
function saveToEnv(key: string, value: string): void {
  const envPath = app.isPackaged
    ? join(process.resourcesPath, ".env")
    : join(__dirname, "../../.env");
  let content = existsSync(envPath) ? readFileSync(envPath, "utf-8") : "";
  const regex = new RegExp(`^${key}=.*$`, "m");
  if (regex.test(content)) {
    content = content.replace(regex, `${key}=${value}`);
  } else {
    content += `${content.endsWith("\n") || content.length === 0 ? "" : "\n"}${key}=${value}\n`;
  }
  writeFileSync(envPath, content);
}

/** 设置页调用：更新 API Key + 当前模型（内存 + .env 双写，重启不丢） */
//当用户输入新key时进行覆盖
export function updateConfig(
  providerId: string,
  apiKeys: Record<string, string>,
): void {
  dynamicProvider = providerId;
  saveToEnv("ACTIVE_PROVIDER", providerId);
  //key是否存在
  const key = apiKeys[providerId]?.trim();

  if (key){ 
    // 覆盖
    dynamicKeys[providerId]=key;
    saveToEnv(`${providerId.toUpperCase()}_API_KEY`, key)
  };
  console.log("当前模型key值已保存, provider:", providerId);
}

//判断是否保存了当前模型得key
export function hasProviderKey(providerId: string): boolean {
  const key = dynamicKeys[providerId] || getEnv(`${providerId.toUpperCase()}_API_KEY`);
  return Boolean(key?.trim());
}
//
export function getProviderKeyStatus(): Record<string, boolean> {
  return Object.keys(PROVIDER_TEMPLATES).reduce<Record<string, boolean>>(
    (status, providerId) => {
      status[providerId] = hasProviderKey(providerId);
      return status;
    },
    {},
  );
}