import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
//
const captureApi = {
  captureFullScreen: () => ipcRenderer.invoke("capture-fullscreen"),
  captureRegion: (bounds: { x: number; y: number; w: number; h: number }) =>
    ipcRenderer.invoke("capture-region", bounds),
};
//
const overlayApi = {
  // 框选确认 → 返回截图的 Buffer
  confirmSelection: (bounds: { x: number; y: number; w: number; h: number }) =>
    ipcRenderer.invoke("capture-confirm-selection", bounds),
  // 取消框选
  cancelSelection: () => ipcRenderer.invoke("capture-cancel-selection"),
  // 关闭 overlay 窗口（渲染进程触发，比如按了 Esc）
  closeOverlay: () => ipcRenderer.send("overlay-close"),
  //overlay-display-changed,主进程通知切换屏幕 渲染进程接收
  onDisplayChanged: (cb: (display: { id: number; bounds: { x: number; y: number; width: number; height: number }; scaleFactor: number }) => void): (() => void) => {
    const handler = (
      _e: IpcRendererEvent,
      display: {
        id: number;
        bounds: { x: number; y: number; width: number; height: number };
        scaleFactor: number;
      },
    ): void => cb(display);

    ipcRenderer.on("overlay-display-changed", handler);

    return () => ipcRenderer.removeListener("overlay-display-changed", handler);
  },
  copySelection: (bounds: { x: number, y: number, w: number, h: number }) => ipcRenderer.invoke('copy-selection', bounds),
  extractSelection: (bounds: { x: number, y: number, w: number, h: number }) => ipcRenderer.invoke('extract-selection', bounds)
};
const aiApi = {
  //发送ocr文字给ai 渲染---主
  AIsolve: (text: string) => ipcRenderer.send("ai-solve", text),
  //接收token 主---渲染
  onToken: (cb: (token: string) => void) => {
    const handler = (_e, token) => cb(token);
    ipcRenderer.on("ai-token", handler);
    //返回off函数 防止重复注册监听事件
    return () => ipcRenderer.removeListener('ai-token', handler);
  },
  //结束
  onDone: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on("ai-done", handler)
    return () => ipcRenderer.removeListener('ai-done', handler)
  },
  //错误
  onError: (cb: (msg: string) => void) => {
    const handler = (_e, msg) => cb(msg)
    ipcRenderer.on("ai-error", handler);
    return () => ipcRenderer.removeListener('ai-error', handler);
  },
  // ==============
  //悬浮窗接收题目，第二个参数是模式 edit/view
  onFloatQuestion: (cb: (text: string, mode?: string, imageDataUrl?: string) => void) => {
    const handler = (_e, text: string, mode: string, imageDataUrl?: string) => cb(text, mode, imageDataUrl)
    ipcRenderer.on("float-question", handler);
    return () => ipcRenderer.removeListener('float-question', handler);
  },
  // 渲染进程通知主进程"我已就绪"
  floatReady: () => ipcRenderer.send("float-ready"),

  // 停止生成
  stopStream: () => ipcRenderer.send("ai-stop"),
};
const floatApi = {
  close: () => ipcRenderer.send("float-close"),
  continueSearch: () => ipcRenderer.send("float-continue"),
  // 渲染---主
  confirmSolve: (text: string) => ipcRenderer.send("float-confirm", text),
};
//
const historyApi = {
  getList: (page?: number, pageSize?: number) =>
    ipcRenderer.invoke("history-list", page, pageSize),
  delete: (id: number) => ipcRenderer.invoke("history-delete", id),
  update: (cb: () => void) => {
    const handler = (): void => cb();
    ipcRenderer.on("history-update", handler);
    return () => ipcRenderer.removeListener('history-update', handler);
  }
};
//设置
const settingsApi = {
  update: (providerId: string, apiKeys: Record<string, string>) =>
    ipcRenderer.invoke("settings-update", providerId, apiKeys),
  get: () => ipcRenderer.invoke("settings-get"),
  //开机自启动
  setAutoLaunch: (enable: boolean) => ipcRenderer.send("set-auto-launch", enable),
  getAutoLaunchStatus: () => ipcRenderer.invoke("get-auto-launch-status"),
  isEnabled: () => ipcRenderer.invoke("get-auto-launch-status"),
};
//
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld("aiApi", aiApi);
    contextBridge.exposeInMainWorld("captureApi", captureApi);
    contextBridge.exposeInMainWorld("overlayApi", overlayApi);
    contextBridge.exposeInMainWorld("floatApi", floatApi);
    contextBridge.exposeInMainWorld("historyApi", historyApi);
    contextBridge.exposeInMainWorld("settingsApi", settingsApi);
  } catch (error) {
    console.error(error);
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI;
  // @ts-ignore (define in dts)
  window.api = api;
}
