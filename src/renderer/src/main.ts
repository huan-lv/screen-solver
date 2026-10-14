import { createApp } from "vue";
import App from "./App.vue";
import { createPinia } from "pinia";
import { router } from "@renderer/router/index";

// 主窗口、Overlay 和 Float 共用同一个 Vue 入口；Pinia 必须在挂载前安装，
// 路由则负责根据 hash 决定当前窗口实际展示的页面。
const app = createApp(App);
app.use(createPinia());
app.use(router);
app.mount("#app");
