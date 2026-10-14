import { BrowserWindow } from "electron";
import { is } from "@electron-toolkit/utils";
import { resolve } from "path";
import { pathToFileURL } from "url";

const securedSessions = new WeakSet<Electron.Session>();

/**
 * 本项目的渲染层不需要浏览器权限 API，因此在 session 边界统一拒绝权限。
 * 即使未来模板误嵌入其他文档，也不能向 Chromium 请求麦克风、摄像头、
 * 地理位置、外部打开或屏幕采集权限。屏幕采集由主进程 desktopCapturer
 * 发起，不经过这里的权限回调。
 */
function secureSession(session: Electron.Session): void {
  if (securedSessions.has(session)) return;
  securedSessions.add(session);

  session.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  session.setPermissionCheckHandler(() => false);
}

/**
 * 将渲染层导航限制在本应用页面内。
 *
 * Markdown 或远程内容不能借此把带有 preload bridge 的 Electron 窗口变成
 * 通用远程浏览器页面；所有导航、重定向、弹窗和 webview 都在这里收口。
 */
export function secureWindowNavigation(win: BrowserWindow): void {
  secureSession(win.webContents.session);

  const blockUntrustedNavigation = (
    event: Electron.Event,
    url: string,
  ): void => {
    if (isAllowedAppUrl(url)) return;
    event.preventDefault();
    console.warn("[Window] blocked renderer navigation:", url);
  };

  win.webContents.on("will-navigate", blockUntrustedNavigation);
  win.webContents.on("will-redirect", blockUntrustedNavigation);

  win.webContents.setWindowOpenHandler(({ url }) => {
    console.warn("[Window] blocked renderer popup:", url);
    return { action: "deny" };
  });

  // 应用不需要嵌入任意网页，即使未来模板误加 webview 也直接禁用。
  win.webContents.on("will-attach-webview", (event) => {
    event.preventDefault();
  });
}

function isAllowedAppUrl(targetUrl: string): boolean {
  try {
    const target = new URL(targetUrl);
    if (is.dev && process.env["ELECTRON_RENDERER_URL"]) {
      const devOrigin = new URL(process.env["ELECTRON_RENDERER_URL"]).origin;
      return target.origin === devOrigin;
    }

    if (target.protocol !== "file:" || (target.hostname !== "" && target.hostname !== "localhost")) {
      return false;
    }

    // 第一次 loadFile() 时当前 URL 仍可能是 about:blank，不能拿 getURL()
    // 与目标地址比较，否则会把应用自己的首个文档拦截掉。这里只允许主进程
    // bundle 旁边生成的 renderer/index.html；overlay/float 使用的 hash 路由
    // 保留放行。
    const expectedPath = pathToFileURL(
      resolve(__dirname, "../renderer/index.html"),
    ).pathname;
    const normalizePath = (pathname: string): string => {
      let decoded = pathname;
      try {
        decoded = decodeURIComponent(pathname);
      } catch {
        // 解码失败时保留原始编码路径，最终等值比较会拒绝异常 URL。
      }
      decoded = decoded.replace(/\\/g, "/");
      return process.platform === "win32" ? decoded.toLowerCase() : decoded;
    };
    return normalizePath(target.pathname) === normalizePath(expectedPath);
  } catch {
    return false;
  }
}
