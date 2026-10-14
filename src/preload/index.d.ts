import { ElectronAPI } from "@electron-toolkit/preload";
declare global {
  interface Window {
    electron: ElectronAPI;
    overlayApi: {
      /** Overlay 页面挂载完成后通知主进程。 */
      overlayReady: () => void;
      /** 传入相对于蒙层的选区，由主进程完成截图/OCR。 */
      confirmSelection: (bounds: {
        x: number;
        y: number;
        w: number;
        h: number;
      }) => Promise<void>;
      /** 取消当前框选。 */
      cancelSelection: () => Promise<void>;
      /** 关闭透明蒙层。 */
      closeOverlay: () => void;
      /** 复制选区截图。 */
      copySelection: (bounds: {
        x: number;
        y: number;
        w: number;
        h: number;
      }) => Promise<void>
      /** 保存选区截图。 */
      saveSelection: (bounds: {
        x: number;
        y: number;
        w: number;
        h: number;
      }) => Promise<void>
      /** 提取选区文字。 */
      extractSelection: (bounds: {
        x: number;
        y: number;
        w: number;
        h: number;
      }) => Promise<void>
    };
    aiApi: {
      /** 将题目发送给主进程。 */
      AIsolve: (text: string) => void;
      /** 监听流式 token，并返回注销函数。 */
      onToken: (cb: (token: string) => void) => () => void;
      /** 监听 AI 完成事件。 */
      onDone: (cb: () => void) => () => void;
      /** 监听 AI 错误。 */
      onError: (cb: (msg: string) => void) => () => void;
      /** 监听截图/OCR错误。 */
      onCaptureError: (cb: (operation: string, message: string) => void) => () => void;
      onCaptureProgress: (cb: (message: string) => void) => () => void;
      onRequestError: (cb: (message: string) => void) => () => void;
      onFloatQuestion: (cb: (text: string, mode?: string, imageDataUrl?: string) => void) => () => void;
      /** 通知主进程悬浮窗页面已挂载。 */
      floatReady: () => void;
      /** 停止当前 AI 流。 */
      stopStream: () => void;
    };
    floatApi: {
      /** 关闭悬浮窗。 */
      close: () => void;
      /** 重新进入框选流程。 */
      continueSearch: () => void;
      /** 确认题目并开始 AI。 */
      confirmSolve: (text: string) => void;
    };
    settingsApi: {
      /** 保存设置。 */
      update: (
        providerId: string,
        apiKeys: Record<string, string>,
        baseURL?: string,
        baiduCredentials?: { apiKey?: string; secretKey?: string },
      ) => Promise<{ ok: boolean }>;
      get: () => Promise<{
        providerId: string;
        baseURL: string;
        baseURLs: Record<string, string>;
        baiduConfigured: boolean;
        secureStorageAvailable: boolean;
        autoLaunchSupported: boolean;
      }>;
      /** 修改开机自启状态。 */
      setAutoLaunch: (enable: boolean) => Promise<boolean>;
      /** 读取开机自启状态。 */
      getAutoLaunchStatus: () => Promise<boolean>;
    };
    historyApi: {
      /** 分页读取历史记录。 */
      getList: (
        page?: number,
        pageSize?: number,
      ) => Promise<
        {
          id: number;
          questionText: string;
          answerText: string;
          provider: string;
          createdAt: string;
        }[]
      >;
      /** 删除历史记录。 */
      delete: (id: number) => Promise<void>;
      /** 监听历史更新。 */
      update: (cb: () => void) => () => void;
    };
    clipboardApi: {
      /** 通过主进程写入文本剪贴板。 */
      writeText: (text: string) => Promise<void>;
    };
  }
}
      /** 监听 OCR 进度。 */
      /** 监听待确认题目流程错误。 */
      /** 监听悬浮窗题目和模式。 */
      /** 读取设置及系统能力。 */
