import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

/**
 * Preload 只暴露白名单 API，不把 ipcRenderer、fs 或 shell 直接交给 renderer。
 * 所有高权限操作仍在主进程执行，返回值和监听注销函数保持为窄接口。
 */
const overlayApi = {
  /** Overlay 页面挂载完成后通知主进程，可以安全显示透明窗口。 */
  overlayReady: () => ipcRenderer.send("overlay-ready"),
  /** 框选确认 -> 主进程截图并执行 OCR/搜题流程。 */
  confirmSelection: (bounds: { x: number; y: number; w: number; h: number }) =>
    ipcRenderer.invoke("confirm-selection", bounds),
  /** 取消当前框选并关闭蒙层。 */
  cancelSelection: () => ipcRenderer.invoke("cancel-selection"),
  /** 从 renderer 请求关闭 overlay 窗口，例如按下 Escape。 */
  closeOverlay: () => ipcRenderer.send("overlay-close"),
  /** 截图并写入系统图片剪贴板。 */
  copySelection: (bounds: { x: number; y: number; w: number; h: number }) => ipcRenderer.invoke('copy-selection', bounds),
  /** 截图并弹出系统保存对话框。 */
  saveSelection: (bounds: { x: number; y: number; w: number; h: number }) => ipcRenderer.invoke('save-selection', bounds),
  /** 截图并执行 OCR，结果显示在悬浮窗中。 */
  extractSelection: (bounds: { x: number; y: number; w: number; h: number }) => ipcRenderer.invoke('extract-selection', bounds),
};
const aiApi = {
  /** 把 OCR/用户编辑后的题目发送给主进程，进入待确认或 AI 流程。 */
  AIsolve: (text: string) => ipcRenderer.send("ai-solve", text),
  /** 监听主进程推送的 AI token，并返回注销函数。 */
  onToken: (cb: (token: string) => void) => {
    const handler = (...[, token]: [IpcRendererEvent, string]): void => cb(token);
    ipcRenderer.on("ai-token", handler);
    // 返回注销函数，避免组件重复挂载后叠加监听器。
    return () => ipcRenderer.removeListener('ai-token', handler);
  },
  /** 监听当前 AI 流结束。 */
  onDone: (cb: () => void) => {
    const handler = (): void => cb();
    ipcRenderer.on("ai-done", handler)
    return () => ipcRenderer.removeListener('ai-done', handler)
  },
  /** 监听 AI 请求错误。 */
  onError: (cb: (msg: string) => void) => {
    const handler = (_e: IpcRendererEvent, msg: string): void => cb(msg)
    ipcRenderer.on("ai-error", handler);
    return () => ipcRenderer.removeListener('ai-error', handler);
  },
  onCaptureError: (cb: (operation: string, message: string) => void) => {
    const handler = (
      _e: IpcRendererEvent,
      operation: string,
      message: string,
    ): void => cb(operation, message);
    ipcRenderer.on("capture-error", handler);
    return () => ipcRenderer.removeListener("capture-error", handler);
  },
  onCaptureProgress: (cb: (message: string) => void) => {
    const handler = (_e: IpcRendererEvent, message: string): void => cb(message);
    ipcRenderer.on("capture-progress", handler);
    return () => ipcRenderer.removeListener("capture-progress", handler);
  },
  onRequestError: (cb: (message: string) => void) => {
    const handler = (_e: IpcRendererEvent, message: string): void => cb(message);
    ipcRenderer.on("ai-request-error", handler);
    return () => ipcRenderer.removeListener("ai-request-error", handler);
  },
  /** 接收主进程发来的悬浮窗内容，mode 为 edit/view/ocr。 */
  onFloatQuestion: (cb: (text: string, mode?: string, imageDataUrl?: string) => void) => {
    const handler = (_e: IpcRendererEvent, text: string, mode: string, imageDataUrl?: string): void => cb(text, mode, imageDataUrl)
    ipcRenderer.on("float-question", handler);
    return () => ipcRenderer.removeListener('float-question', handler);
  },
  /** 悬浮窗页面挂载完成后通知主进程。 */
  floatReady: () => ipcRenderer.send("float-ready"),

  /** 中止当前 AI 流式请求。 */
  stopStream: () => ipcRenderer.send("ai-stop"),
};
const floatApi = {
  /** 关闭当前悬浮窗。 */
  close: () => ipcRenderer.send("float-close"),
  /** 关闭悬浮窗并重新打开跨屏框选蒙层。 */
  continueSearch: () => ipcRenderer.send("float-continue"),
  /** 把用户确认后的题目发送给主进程开始 AI 搜索。 */
  confirmSolve: (text: string) => ipcRenderer.send("float-confirm", text),
};

const historyApi = {
  /** 分页读取历史记录。 */
  getList: (page?: number, pageSize?: number) =>
    ipcRenderer.invoke("history-list", page, pageSize),
  /** 删除指定历史记录。 */
  delete: (id: number) => ipcRenderer.invoke("history-delete", id),
  /** 监听历史数据更新，并返回注销函数。 */
  update: (cb: () => void) => {
    const handler = (): void => cb();
    ipcRenderer.on("history-update", handler);
    return () => ipcRenderer.removeListener('history-update', handler);
  }
};

const clipboardApi = {
  /** 通过主进程写入系统文本剪贴板。 */
  writeText: (text: string) => ipcRenderer.invoke("clipboard-write-text", text),
};

const settingsApi = {
  /** 保存 AI、OCR 凭据和可选的自定义服务地址。 */
  update: (
    providerId: string,
    apiKeys: Record<string, string>,
    baseURL?: string,
    baiduCredentials?: { apiKey?: string; secretKey?: string },
  ) =>
    ipcRenderer.invoke(
      "settings-update",
      providerId,
      apiKeys,
      baseURL,
      baiduCredentials,
    ),
  get: () => ipcRenderer.invoke("settings-get"),
  /** 设置开机自启并返回操作系统实际状态。 */
  setAutoLaunch: (enable: boolean) =>
    ipcRenderer.invoke("set-auto-launch", enable),
  /** 读取操作系统当前开机自启状态。 */
  getAutoLaunchStatus: () => ipcRenderer.invoke("get-auto-launch-status"),
};

// 仅在 contextIsolation 开启时暴露桥接对象，避免退化为直接注入全局 Node API。
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld("aiApi", aiApi);
    contextBridge.exposeInMainWorld("overlayApi", overlayApi);
    contextBridge.exposeInMainWorld("floatApi", floatApi);
    contextBridge.exposeInMainWorld("historyApi", historyApi);
    contextBridge.exposeInMainWorld("clipboardApi", clipboardApi);
    contextBridge.exposeInMainWorld("settingsApi", settingsApi);
  } catch (error) {
    console.error(error);
  }
}
/** 监听截图/OCR流程错误。 */
/** 监听 OCR 进度提示。 */
/** 监听主进程对编辑题目流程的错误提示。 */
