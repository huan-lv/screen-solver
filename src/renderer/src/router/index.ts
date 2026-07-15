/**
 * Vue Router 配置
 *
 * 必须用 hash 模式 — Electron 加载 file:// 协议，history 模式需要服务端不支持
 * overlay / float 路由绕过 AppLayout（它们是独立窗口）
 */
import { createRouter, createWebHashHistory } from "vue-router";

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: "/", redirect: "/history" },
    { path: "/history", name: "history", component: () => import("../views/HistoryView.vue") },
    { path: "/settings", name: "settings", component: () => import("../views/SettingsView.vue") },
    { path: "/overlay", name: "overlay", component: () => import("@renderer/views/OverlayView.vue") },
    { path: "/float", name: "float", component: () => import("@renderer/views/FloatView.vue") },
  ],
});
