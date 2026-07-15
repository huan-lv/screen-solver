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
          <span class="nav-icon">📋</span>
          <span class="nav-label">搜题历史</span>
        </router-link>
        <router-link
          to="/settings"
          class="nav-item"
          active-class="nav-item--active"
        >
          <span class="nav-icon">⚙</span>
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
  background: #f8f9fa;
}

.sidebar {
  width: 180px;
  background: #fff;
  border-right: 1px solid #dee2e6;
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
}

.sidebar-header {
  padding: 18px 14px 10px;
  border-bottom: 1px solid #f1f3f5;
}
.sidebar-header h2 {
  font-size: 15px;
  font-weight: 600;
  color: #333;
  margin: 0;
}

.sidebar-nav {
  flex: 1;
  padding: 6px;
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 14px;
  border-radius: 6px;
  color: #495057;
  text-decoration: none;
  font-size: 13px;
  margin-bottom: 1px;
}
.nav-item:hover {
  background: #f1f3f5;
}
.nav-item--active {
  background: #e9ecef;
  color: #212529;
  font-weight: 500;
}

.nav-icon {
  font-size: 14px;
}
.nav-label {
  white-space: nowrap;
}

.sidebar-footer {
  padding: 10px 14px;
  border-top: 1px solid #f1f3f5;
}
.version {
  font-size: 10px;
  color: #adb5bd;
}

.content {
  flex: 1;
  overflow-y: auto;
  padding: 20px 24px;
}
</style>
