<script setup lang="ts">
withDefaults(defineProps<{ sidebarOpen?: boolean; keepSidebarMounted?: boolean; contentTag?: 'main' | 'div' }>(), {
  sidebarOpen: true,
  contentTag: 'main',
})
</script>

<template>
  <div class="zhijian-ui app-shell">
    <div v-if="$slots.rail" class="shell-rail"><slot name="rail" /></div>
    <div class="shell-window" :class="{ 'sidebar-open': sidebarOpen && $slots.sidebar, 'has-header': $slots.header }">
      <div v-if="$slots.header" class="shell-header"><slot name="header" /></div>
      <aside v-if="(sidebarOpen || keepSidebarMounted) && $slots.sidebar" class="shell-sidebar" :inert="!sidebarOpen"><slot name="sidebar" /></aside>
      <component :is="contentTag" class="shell-main"><slot /></component>
    </div>
  </div>
</template>

<style scoped>
.app-shell {
  display: flex;
  gap: var(--zj-shell-gap, 8px);
  min-height: var(--zj-shell-height, 680px);
}

.shell-rail { width: var(--zj-rail-width, 58px); flex: none; }
.shell-window {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  flex: 1;
  min-width: 0;
  background: var(--zj-surface);
  border-radius: 18px;
  box-shadow: inset 0 1px 1px #ffffff30, var(--zj-gutter-shadow, 0 22px 50px #24242435);
  overflow: hidden;
}
.shell-window.sidebar-open { grid-template-columns: var(--zj-sidebar-width, 276px) minmax(0, 1fr); }
.shell-window.has-header { grid-template-rows: auto minmax(0, 1fr); }
.shell-header { grid-column: 1 / -1; min-width: 0; }
.shell-sidebar { min-width: 0; }
.shell-sidebar[inert] { display: none; }
.shell-main {
  min-width: 0;
  margin: 4.5px 4.5px 4.5px 0;
  border-radius: 9px;
  background: var(--zj-main-surface, #a3a3a3);
  box-shadow: -1px 0 1px #ffffff20, inset 1px 0 #ffffff0a,
    inset 0 1px 2px #2b2b2b1a, inset -1px -1px 1px #ffffff3b;
}
.shell-window:not(.sidebar-open) .shell-main { margin-left: 4.5px; }

@media (max-width: 760px) {
  .app-shell { --zj-shell-height: auto; }
  .shell-window.sidebar-open { grid-template-columns: minmax(0, 1fr); }
  .shell-window.has-header.sidebar-open { grid-template-rows: auto auto minmax(0, 1fr); }
  .shell-main { margin-left: 4.5px; }
}
</style>
