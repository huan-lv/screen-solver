/**
 * AI 模型配置注册表。
 *
 * API Key 优先级：本次运行内存 > 系统密钥环中的加密配置 > 开发环境 .env。
 * 安装包不加载 .env，因此陌生机器不会继承开发机密钥。
 */
import { app, safeStorage } from "electron";
import {
  getSettingsStore,
  type AppSettings,
} from "../configStore";

export interface Provider {
  id: string;
  name: string;
  apiKey: string;
  baseURL: string;
  model: string;
}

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
    model: "glm-4-flash",
  },
  gpt5: {
    id: "gpt5",
    name: "GPT-5",
    // 只提供本机默认值；局域网/云端地址必须由用户显式配置。
    baseURL: "http://127.0.0.1:3000/v1",
    model: "gpt-5.5",
  },
};

type StoredSettings = AppSettings;
const getStore = getSettingsStore;
const dynamicKeys: Record<string, string> = Object.create(null) as Record<
  string,
  string
>;
let dynamicProvider = "";
const dynamicBaseURLs: Record<string, string> = Object.create(null) as Record<
  string,
  string
>;
let dynamicBaiduApiKey = "";
let dynamicBaiduSecretKey = "";
const ENCRYPTED_PREFIX = "safe:";
let warnedNoEncryption = false;
let warnedPlaintextConfig = false;

function readStoreValue(key: keyof StoredSettings): unknown {
  const currentStore = getStore();
  if (!currentStore) return undefined;
  try {
    return currentStore.get(key);
  } catch (error) {
    console.warn(`[Settings] 无法读取 ${String(key)} 配置，将使用默认值:`, error);
    return undefined;
  }
}

/** 安全写入配置；userData 只读时保留本次运行内存状态，不阻断界面。 */
function setStoreValue<K extends keyof StoredSettings>(
  key: K,
  value: StoredSettings[K],
): void {
  const currentStore = getStore();
  if (!currentStore) return;
  try {
    currentStore.set(key, value);
  } catch (error) {
    // userData 只读时当前运行仍需可用；敏感值无法持久化时只保留在内存，
    // 不能因为配置文件不可写而阻断整个应用。
    console.warn(
      `[Settings] 无法持久化 ${String(key)}，本次运行仍会使用新配置:`,
      error instanceof Error ? error.message : String(error),
    );
  }
}

/** 读取环境变量；打包环境默认拒绝继承开发机凭据和 endpoint 覆盖。 */
function getEnv(key: string, disallowPackaged = false): string {
  // 打包程序可能由 Explorer、开机自启或企业包装器启动，并意外继承开发机
  // 环境。不能把凭据、endpoint 或模型覆盖带到安装包中；开发环境仍保留
  // .env 和环境变量工作流。
  if (disallowPackaged && app.isPackaged) return "";
  const value = process.env[key];
  return typeof value === "string" ? value : "";
}

function isProviderId(
  value: unknown,
): value is keyof typeof PROVIDER_TEMPLATES {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(PROVIDER_TEMPLATES, value)
  );
}

/** 从 electron-store 安全读取字符串，不信任损坏或类型异常的配置文件。 */
function readStoredString(map: unknown, key: string): string {
  if (!map || typeof map !== "object" || Array.isArray(map)) return "";
  if (!Object.prototype.hasOwnProperty.call(map, key)) return "";
  const value = (map as Record<string, unknown>)[key];
  return typeof value === "string" ? value.trim() : "";
}

/** 校验并规范化用户自定义 AI 服务地址。 */
function normalizeBaseURL(value: string): string {
  if (value.length > 2048) throw new Error("AI 服务地址过长");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("AI 服务地址无效");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    !url.hostname ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error("AI 服务地址必须是 http(s) URL，且不能包含账号密码");
  }
  return url.toString().replace(/\/+$/, "");
}

/** 判断当前平台是否能使用操作系统安全存储。 */
function encryptionAvailable(): boolean {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

export function isSecureStorageAvailable(): boolean {
  return encryptionAvailable();
}

/**
 * 解码配置中的敏感值。
 *
 * 新值使用 safeStorage 加密；旧版本明文值只在系统密钥环可用时读取并由
 * 上层迁移，否则直接忽略，避免继续使用无法保护的明文凭据。
 */
function decodeStoredKey(value: unknown): string {
  if (typeof value !== "string" || !value) return "";
  if (!value.startsWith(ENCRYPTED_PREFIX)) {
    // 旧版本可能把凭据明文保存。系统密钥环不可用时不要继续使用，否则会
    // 悄悄保留一份无法保护的敏感值；用户可在设置页重新填写。
    if (!encryptionAvailable()) {
      if (!warnedPlaintextConfig) {
        warnedPlaintextConfig = true;
        console.warn(
          "[Settings] 检测到旧版明文敏感配置，但系统密钥存储不可用，已忽略该配置；请在设置页重新填写。",
        );
      }
      return "";
    }
    // 密钥环可用时，由 readStoredKey/readStoredSecret 立即迁移为加密表示。
    return value;
  }
  if (!encryptionAvailable()) return "";

  try {
    return safeStorage.decryptString(
      Buffer.from(value.slice(ENCRYPTED_PREFIX.length), "base64"),
    );
  } catch {
    return "";
  }
}

/** 加密保存指定供应商的 API Key；加密不可用时删除旧持久化值。 */
function persistKey(providerId: string, key: string): void {
  if (!encryptionAvailable()) {
    // 当前平台不能保护新凭据时，不要留下旧明文值。调用方本次运行仍可使用
    // 内存中的 key，但磁盘副本必须不可继续使用。
    removeStoredValue("apiKeys", providerId);
    if (!warnedNoEncryption) {
      warnedNoEncryption = true;
      console.warn(
        "[Settings] 系统密钥存储不可用，API Key 仅保存在本次运行内存中",
      );
    }
    return;
  }

  try {
    const currentStore = getStore();
    if (!currentStore) return;
    const rawStoredKeys = readStoreValue("apiKeys");
    const storedKeys =
      rawStoredKeys &&
      typeof rawStoredKeys === "object" &&
      !Array.isArray(rawStoredKeys)
        ? { ...(rawStoredKeys as Record<string, string>) }
        : {};
    storedKeys[providerId] = `${ENCRYPTED_PREFIX}${safeStorage
      .encryptString(key)
      .toString("base64")}`;
    currentStore.set("apiKeys", storedKeys);
  } catch (error) {
    removeStoredValue("apiKeys", providerId);
    console.warn(
      "[Settings] API Key 加密保存失败，仅保留在本次运行内存中:",
      error instanceof Error ? error.message : String(error),
    );
  }
}

/** 读取指定供应商 API Key，并在条件允许时把旧明文迁移为加密值。 */
function readStoredKey(providerId: string): string {
  const raw = readStoredString(readStoreValue("apiKeys"), providerId);
  if (raw && !raw.startsWith(ENCRYPTED_PREFIX) && !encryptionAvailable()) {
    removeStoredValue("apiKeys", providerId);
  }
  const decoded = decodeStoredKey(raw);

  // 将旧版本明文值迁移为系统密钥环加密值，不把密钥写入日志。
  if (
    decoded &&
    raw &&
    !raw.startsWith(ENCRYPTED_PREFIX) &&
    encryptionAvailable()
  ) {
    persistKey(providerId, decoded);
  }
  return decoded;
}

/** 加密保存百度 OCR Secret/API 等敏感配置。 */
function persistSecret(name: string, value: string): void {
  if (!encryptionAvailable()) {
    removeStoredValue("secrets", name);
    if (!warnedNoEncryption) {
      warnedNoEncryption = true;
      console.warn(
        "[Settings] 系统密钥存储不可用，敏感配置仅保存在本次运行内存中",
      );
    }
    return;
  }
  try {
    const currentStore = getStore();
    if (!currentStore) return;
    const rawSecrets = readStoreValue("secrets");
    const secrets =
      rawSecrets &&
      typeof rawSecrets === "object" &&
      !Array.isArray(rawSecrets)
        ? { ...(rawSecrets as Record<string, string>) }
        : {};
    secrets[name] = `${ENCRYPTED_PREFIX}${safeStorage
      .encryptString(value)
      .toString("base64")}`;
    currentStore.set("secrets", secrets);
  } catch (error) {
    removeStoredValue("secrets", name);
    console.warn(
      "[Settings] 敏感配置加密保存失败，仅保留在本次运行内存中:",
      error instanceof Error ? error.message : String(error),
    );
  }
}

/** 从持久化配置中删除指定敏感字段。 */
function removeStoredValue(
  group: "apiKeys" | "secrets",
  name: string,
): void {
  const currentStore = getStore();
  if (!currentStore) return;
  const raw = readStoreValue(group);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  const values = { ...(raw as Record<string, string>) };
  delete values[name];
  try {
    currentStore.set(group, values);
  } catch (error) {
    console.warn(
      `[Settings] 无法清除 ${group} 中的旧配置:`,
      error instanceof Error ? error.message : String(error),
    );
  }
}

/** 读取百度 OCR 等敏感配置，并按条件完成旧值迁移。 */
function readStoredSecret(name: string): string {
  const raw = readStoredString(readStoreValue("secrets"), name);
  if (raw && !raw.startsWith(ENCRYPTED_PREFIX) && !encryptionAvailable()) {
    removeStoredValue("secrets", name);
  }
  const decoded = decodeStoredKey(raw);
  if (
    decoded &&
    raw &&
    !raw.startsWith(ENCRYPTED_PREFIX) &&
    encryptionAvailable()
  ) {
    persistSecret(name, decoded);
  }
  return decoded;
}

/**
 * 获取指定供应商配置。
 *
 * API Key 的读取优先级是本次运行内存、加密持久化配置、开发环境变量；
 * endpoint 则优先使用运行时/持久化覆盖值，非法覆盖会回退到内置默认值。
 */
export function getProvider(id: string): Provider {
  if (!isProviderId(id)) throw new Error(`未知模型: ${id}`);
  const template = PROVIDER_TEMPLATES[id];

  const apiKey =
    dynamicKeys[id] ||
    readStoredKey(id) ||
    getEnv(`${id.toUpperCase()}_API_KEY`, true).trim();
  const configuredBaseURL =
    dynamicBaseURLs[id] ||
    readStoredString(readStoreValue("baseURLs"), id) ||
    getEnv(`${id.toUpperCase()}_BASE_URL`, true).trim();
  let normalizedBaseURL: string | undefined;
  if (configuredBaseURL) {
    try {
      normalizedBaseURL = normalizeBaseURL(configuredBaseURL);
    } catch (error) {
      // 手工编辑的配置不能让设置/历史窗口打不开。只忽略持久化的坏值，
      // 回退到供应商已知的默认地址；updateConfig 仍会拒绝新输入的非法地址。
      console.warn(
        `[Settings] ${id} 的服务地址无效，已回退默认地址:`,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  return {
    ...template,
    ...(normalizedBaseURL ? { baseURL: normalizedBaseURL } : {}),
    apiKey,
  };
}

/** 获取当前激活的模型 ID；非法环境变量不会改变默认模型。 */
export function getActiveProviderId(): string {
  const storedProvider = readStoreValue("activeProvider");
  const candidate =
    dynamicProvider ||
    (typeof storedProvider === "string" ? storedProvider : "") ||
    getEnv("ACTIVE_PROVIDER", true) ||
    "deepseek";
  return isProviderId(candidate) ? candidate : "deepseek";
}

/**
 * 设置页调用：更新当前模型、API Key 和可选 endpoint。
 *
 * undefined 表示不修改 endpoint，空字符串表示恢复默认 endpoint；API Key
 * 的清除由显式空字符串触发，避免用户切换模型时误删其他配置。
 */
export function updateConfig(
  providerId: string,
  apiKeys: Record<string, string>,
  baseURL?: string,
): void {
  if (!isProviderId(providerId)) throw new Error("未知模型，无法保存设置");
  if (!apiKeys || typeof apiKeys !== "object") {
    throw new Error("API Key 配置格式无效");
  }

  if (Array.isArray(apiKeys)) {
    throw new Error("API Key 配置格式无效");
  }
  const rawKey = Object.prototype.hasOwnProperty.call(apiKeys, providerId)
    ? apiKeys[providerId]
    : undefined;
  if (rawKey !== undefined && typeof rawKey !== "string") {
    throw new Error("API Key 必须是文本");
  }
  const key = rawKey?.trim();
  if (key && key.length > 4096) throw new Error("API Key 长度超出限制");
  if (baseURL !== undefined && typeof baseURL !== "string") {
    throw new Error("AI 服务地址必须是文本");
  }
  // 显式空字符串表示“恢复供应商默认地址”。undefined 表示“不修改该供应商
  // endpoint”，这样设置页切换模型时不会误删另一模型的地址。
  const normalizedBaseURL =
    baseURL !== undefined && baseURL.trim()
      ? normalizeBaseURL(baseURL.trim())
      : undefined;

  dynamicProvider = providerId;
  setStoreValue("activeProvider", providerId);
  if (rawKey !== undefined) {
    if (key) {
      dynamicKeys[providerId] = key;
      persistKey(providerId, key);
    } else {
      delete dynamicKeys[providerId];
      removeStoredValue("apiKeys", providerId);
    }
  }
  if (baseURL !== undefined) {
    const rawBaseURLs = readStoreValue("baseURLs");
    const baseURLs =
      rawBaseURLs &&
      typeof rawBaseURLs === "object" &&
      !Array.isArray(rawBaseURLs)
        ? { ...(rawBaseURLs as Record<string, string>) }
        : {};
    if (normalizedBaseURL) {
      dynamicBaseURLs[providerId] = normalizedBaseURL;
      baseURLs[providerId] = normalizedBaseURL;
    } else {
      delete dynamicBaseURLs[providerId];
      delete baseURLs[providerId];
    }
    setStoreValue("baseURLs", baseURLs);
  }
}

/** 读取百度 OCR 凭据；安装包通过设置页保存，开发环境可继续使用 .env。 */
export function getBaiduCredentials(): {
  apiKey: string;
  secretKey: string;
} {
  return {
    apiKey:
      dynamicBaiduApiKey ||
      readStoredSecret("baiduApiKey") ||
      getEnv("BAIDU_OCR_API_KEY", true).trim(),
    secretKey:
      dynamicBaiduSecretKey ||
      readStoredSecret("baiduSecretKey") ||
      getEnv("BAIDU_OCR_SECRET_KEY", true).trim(),
  };
}

/**
 * 更新百度 OCR 凭据。
 *
 * 每个字段都可以单独更新；空字符串表示删除对应凭据。实际持久化会根据
 * safeStorage 能力决定使用系统密钥环还是仅保留在本次运行内存。
 */
export function updateBaiduCredentials(
  credentials: { apiKey?: string; secretKey?: string },
): void {
  if (
    !credentials ||
    typeof credentials !== "object" ||
    Array.isArray(credentials)
  ) {
    throw new Error("百度 OCR 凭据格式无效");
  }
  for (const [field, secretName] of [
    ["apiKey", "baiduApiKey"],
    ["secretKey", "baiduSecretKey"],
  ] as const) {
    if (!Object.prototype.hasOwnProperty.call(credentials, field)) continue;
    const value = credentials[field];
    if (typeof value !== "string") {
      throw new Error("百度 OCR 凭据必须是文本");
    }
    const normalized = value.trim();
    if (normalized.length > 4096) {
      throw new Error("百度 OCR 凭据长度超出限制");
    }
    if (field === "apiKey") dynamicBaiduApiKey = normalized;
    else dynamicBaiduSecretKey = normalized;
    if (normalized) persistSecret(secretName, normalized);
    else removeStoredValue("secrets", secretName);
  }
}

/** 判断指定模型是否已有可用 API Key，但不返回 Key 内容。 */
export function hasProviderKey(providerId: string): boolean {
  if (!isProviderId(providerId)) return false;
  const key =
    dynamicKeys[providerId] ||
    readStoredKey(providerId) ||
    getEnv(`${providerId.toUpperCase()}_API_KEY`, true);
  return Boolean(key?.trim());
}

/** 返回各模型是否已经配置 API Key，供设置页显示状态。 */
export function getProviderKeyStatus(): Record<string, boolean> {
  return Object.keys(PROVIDER_TEMPLATES).reduce<Record<string, boolean>>(
    (status, providerId) => {
      status[providerId] = hasProviderKey(providerId);
      return status;
    },
    {},
  );
}

/** 返回设置页所需的非敏感 endpoint 配置，不返回任何 API Key。 */
export function getProviderBaseURLs(): Record<string, string> {
  return Object.keys(PROVIDER_TEMPLATES).reduce<Record<string, string>>(
    (urls, providerId) => {
      try {
        urls[providerId] = getProvider(providerId).baseURL;
      } catch (error) {
        // 可选的环境变量/存储覆盖值损坏时，不能让整个设置页无法加载。
        // 显示供应商安全的内置地址，用户可在界面中修正。
        console.warn(
          `[Settings] ${providerId} 服务地址无效，将显示默认地址:`,
          error instanceof Error ? error.message : String(error),
        );
        urls[providerId] = PROVIDER_TEMPLATES[providerId].baseURL;
      }
      return urls;
    },
    {},
  );
}
