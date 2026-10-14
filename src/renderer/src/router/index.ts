/**
 * Vue Router 配置
 *
 * 必须使用 hash 模式：Electron 打包后通过 file:// 加载，不能依赖服务端回退。
 * overlay / float 路由绕过 AppLayout，因为它们运行在独立 BrowserWindow 中。
 */
import { createRouter, createWebHashHistory } from "vue-router";

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    // 根路由只作为主窗口入口，辅助窗口会直接加载带 hash 的目标路由。
    { path: "/", redirect: "/history" },
    { path: "/history", name: "history", component: () => import("../views/HistoryView.vue") },
    { path: "/settings", name: "settings", component: () => import("../views/SettingsView.vue") },
    { path: "/overlay", name: "overlay", component: () => import("@renderer/views/OverlayView.vue") },
    { path: "/float", name: "float", component: () => import("@renderer/views/FloatView.vue") },
  ],
});
