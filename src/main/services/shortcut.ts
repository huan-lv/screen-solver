/**
 * 全局快捷键管理
 * F2          — 唤起全屏框选蒙层
 * Escape      — 取消框选 / 关闭蒙层
 */
import { globalShortcut } from "electron";
import {
  createOverlayWindow,
  closeOverlayWindow,
  getOverlayWindow,
} from "../windows/overlayWindow";

let shortcutsRegistered = false;

/** 注册全局 F2/Escape，并保证重复调用不会重复绑定系统快捷键。 */
export function regShortcuts(): void {
  if (shortcutsRegistered) return;
  const f2Registered = globalShortcut.register("F2", () => {
    try {
      const win = getOverlayWindow();
      if (win && !win.isDestroyed()) {
        closeOverlayWindow();
        return;
      }
      createOverlayWindow();
    } catch (error) {
      console.error(
        "[Shortcut] 创建截图蒙层失败:",
        error instanceof Error ? error.message : String(error),
      );
    }
  });

  const escapeRegistered = globalShortcut.register("Escape", () => {
    try {
      closeOverlayWindow();
    } catch (error) {
      console.error(
        "[Shortcut] 关闭截图蒙层失败:",
        error instanceof Error ? error.message : String(error),
      );
    }
  });
  shortcutsRegistered = f2Registered && escapeRegistered;
  if (!f2Registered) console.warn("[Shortcut] F2 注册失败，可从托盘菜单开始搜题");
  if (!escapeRegistered) console.warn("[Shortcut] Escape 注册失败");
}

/** 应用退出时注销全部全局快捷键，避免进程残留后继续拦截键盘。 */
export function unregShortcuts(): void {
  globalShortcut.unregisterAll();
  shortcutsRegistered = false;
}
