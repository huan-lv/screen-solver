import type { BrowserWindow, IpcMainEvent, IpcMainInvokeEvent } from "electron";

export type RendererIpcEvent = IpcMainEvent | IpcMainInvokeEvent;

/**
 * IPC 是主进程与渲染进程之间的权限边界。
 *
 * 同时校验 BrowserWindow 身份和 main frame，防止子 frame 或被导航进来的
 * 远程页面调用截图、文件、密钥和系统设置等高权限接口。
 */
export function assertTrustedRenderer(
  event: RendererIpcEvent,
  allowedWindow: BrowserWindow | null | Array<BrowserWindow | null>,
  channel: string,
): void {
  const candidates = Array.isArray(allowedWindow)
    ? allowedWindow
    : [allowedWindow];
  const trustedWindow = candidates.find(
    (window) =>
      window &&
      !window.isDestroyed() &&
      event.sender === window.webContents,
  );
  if (
    !trustedWindow ||
    event.senderFrame !== event.sender.mainFrame
  ) {
    throw new Error(`拒绝未授权的 IPC 请求: ${channel}`);
  }
}
