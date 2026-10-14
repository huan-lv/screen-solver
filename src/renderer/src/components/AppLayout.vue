<template>
  <div class="layout">
    <!-- 侧边导航 -->
    <aside class="sidebar">
      <div class="sidebar-header">
        <h2>Screen Solver</h2>
      </div>
      <nav class="sidebar-nav">
        <router-link
          to="/history"
          class="nav-item"
          active-class="nav-item--active"
        >
          <span class="nav-icon"></span>
          <span class="nav-label">搜题历史</span>
        </router-link>
        <router-link
          to="/settings"
          class="nav-item"
          active-class="nav-item--active"
        >
          <span class="nav-icon"></span>
          <span class="nav-label">设置</span>
        </router-link>
      </nav>
      <div class="sidebar-footer">
        <span class="version">v1.0.0</span>
      </div>
    </aside>

    <!-- 右侧内容区 -->
    <main class="content">
      <router-view />
    </main>
  </div>
</template>

<script setup lang="ts">
// 主窗口只负责承载导航和内容路由；Overlay/Float 辅助窗口在 App.vue 中绕过
// 这层布局，避免把主窗口的侧边栏渲染到透明或悬浮窗口里。
</script>

<style scoped>
.layout {
  display: flex;
  height: 100vh;
  overflow: hidden;
  background: var(--ui-bg);
}

.sidebar {
  width: 184px;
  background: #ffffff;
  border-right: 1px solid var(--ui-border);
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
}

.sidebar-header {
  padding: 25px 18px 20px;
}

.sidebar-header h2 {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 800;
  color: var(--ui-text);
  margin: 0;
  letter-spacing: 0;
}

.sidebar-header h2::before {
  width: 10px;
  height: 10px;
  border-radius: 3px;
  background: var(--ui-accent);
  box-shadow: none;
  content: "";
}

.sidebar-nav {
  flex: 1;
  padding: 4px 10px 16px;
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 38px;
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: 7px;
  color: var(--ui-text-muted);
  text-decoration: none;
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 3px;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease,
    transform 0.12s ease,
    box-shadow 0.16s ease;
}

.nav-item:hover {
  background: #f4f7f6;
  border-color: transparent;
  color: var(--ui-text);
  transform: none;
}

.nav-item--active {
  background: var(--ui-accent-soft);
  border-color: transparent;
  color: var(--ui-accent);
  font-weight: 700;
  box-shadow: none;
}

.nav-icon {
  width: 3px;
  height: 14px;
  border-radius: 999px;
  background: currentColor;
  opacity: 0.45;
  box-shadow: none;
  transform: none;
}

.nav-label {
  white-space: nowrap;
}

.sidebar-footer {
  padding: 18px;
  border-top: 0;
}

.version {
  font-size: 11px;
  color: var(--ui-text-faint);
}

.content {
  flex: 1;
  overflow-y: auto;
  padding: 38px 42px 44px;
  background: var(--ui-bg);
}
</style>
