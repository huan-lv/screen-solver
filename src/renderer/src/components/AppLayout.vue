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
// 目前只是一个纯布局，后续会在这里加逻辑（比如窗口最小化按钮）
</script>

<style scoped>
.layout {
  display: flex;
  height: 100vh;
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-window-radius);
  background: rgba(8, 11, 15, 0.92);
  box-shadow: var(--ui-shadow);
}

.sidebar {
  width: 158px;
  background: rgba(10, 14, 20, 0.74);
  border-right: 1px solid var(--ui-border);
  box-shadow: 10px 0 34px rgba(0, 0, 0, 0.22);
  backdrop-filter: blur(18px);
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
}

.sidebar-header {
  padding: 15px 12px 11px;
  border-bottom: 1px solid var(--ui-border);
}

.sidebar-header h2 {
  font-size: 13px;
  font-weight: 700;
  color: var(--ui-text);
  margin: 0;
  letter-spacing: 0;
}

.sidebar-nav {
  flex: 1;
  padding: 8px;
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 33px;
  padding: 7px 10px;
  border: 1px solid transparent;
  border-radius: 6px;
  color: var(--ui-text-muted);
  text-decoration: none;
  font-size: 13px;
  margin-bottom: 4px;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease,
    transform 0.12s ease,
    box-shadow 0.16s ease;
}

.nav-item:hover {
  background: rgba(255, 255, 255, 0.07);
  border-color: var(--ui-border);
  color: var(--ui-text);
  transform: translateX(1px);
}

.nav-item--active {
  background: var(--ui-accent-soft);
  border-color: var(--ui-accent-strong);
  color: var(--ui-accent);
  font-weight: 700;
  box-shadow: inset 3px 0 0 var(--ui-accent);
}

.nav-icon {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: currentColor;
  opacity: 0.38;
}

.nav-label {
  white-space: nowrap;
}

.sidebar-footer {
  padding: 8px 12px;
  border-top: 1px solid var(--ui-border);
}

.version {
  font-size: 10px;
  color: var(--ui-text-faint);
}

.content {
  flex: 1;
  overflow-y: auto;
  padding: 14px 16px;
}
</style>
