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

export function regShortcuts(): void {
  globalShortcut.register("F2", () => {
    const win = getOverlayWindow();
    if (win && !win.isDestroyed()) closeOverlayWindow();
    createOverlayWindow();
  });

  globalShortcut.register("Escape", () => closeOverlayWindow());
}

/** 应用退出时注销所有快捷键 */
export function unregShortcuts(): void {
  globalShortcut.unregisterAll();
}
