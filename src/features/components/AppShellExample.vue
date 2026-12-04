<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { AppShell, IconRail, PageHeading, ProfileHeader, SearchField, SidebarNav, SidebarToggle, ZhijianIcons } from '../../ui'
import type { NavigationItem } from '../../ui'

const sections = {
  home: {
    label: '工作台', icon: ZhijianIcons.HomeIcon,
    items: [{ id: 'overview', label: '首页', icon: ZhijianIcons.HomeIcon, description: '从这里打开常用入口。' }],
  },
  library: {
    label: '组件库', icon: ZhijianIcons.LibraryIcon,
    items: [
      { id: 'layouts', label: '布局', icon: ZhijianIcons.SidebarToggleIcon, description: '组合侧栏、顶部工具条和内容面板。' },
      { id: 'inputs', label: '输入', icon: ZhijianIcons.ExploreIcon, description: '用于搜索和筛选的输入组件。' },
    ],
  },
  settings: {
    label: '设置', icon: ZhijianIcons.SettingsIcon,
    items: [{ id: 'appearance', label: '外观', icon: ZhijianIcons.SettingsIcon, description: '调整工作台的界面偏好。' }],
  },
} as const
const railItems: readonly NavigationItem[] = [
  { id: 'home', ...sections.home },
  { id: 'library', ...sections.library },
]
const sectionId = ref<keyof typeof sections>('library')
const selected = ref<string>(sections.library.items[0].id)
const sidebarOpen = ref(true)
const shell = useTemplateRef('previewShell')
const query = ref('')
const section = computed(() => sections[sectionId.value])
const page = computed(() => section.value.items.find((item) => item.id === selected.value) ?? section.value.items[0])
const groups = computed(() => {
  const term = sectionId.value === 'library' ? query.value.trim() : ''
  const items = section.value.items.filter(({ label }) => label.includes(term))
  return items.length ? [{ label: section.value.label, items }] : []
})

async function selectSection(id: string) {
  if (id !== 'home' && id !== 'library' && id !== 'settings') return
  if (sectionId.value !== id) {
    sectionId.value = id
    selected.value = sections[id].items[0].id
    query.value = ''
    sidebarOpen.value = true
    await nextTick()
    shell.value?.scrollSidebarToTop()
    return
  }
  sidebarOpen.value = true
}
</script>

<template>
  <div class="shell-example-frame">
    <AppShell ref="previewShell" class="shell-example" header-placement="content" content-tag="div" :sidebar-open="sidebarOpen" keep-sidebar-mounted>
      <template #rail>
        <IconRail :model-value="sectionId" :items="railItems" navigation-label="预览一级导航" current-kind="location"
          show-settings settings-label="预览设置" :settings-active="sectionId === 'settings'"
          @select="selectSection" @settings="selectSection('settings')">
          <template #brand><ZhijianIcons.WorkspaceIcon class="zj-icon" aria-hidden="true" /></template>
        </IconRail>
      </template>
      <template #header>
        <div class="preview-toolbar">
          <SidebarToggle :expanded="sidebarOpen" expand-label="展开预览侧栏" collapse-label="收起预览侧栏"
            @toggle="sidebarOpen = !sidebarOpen" />
          <ProfileHeader v-if="sectionId === 'home' && !sidebarOpen" name="示例用户" compact />
          <span class="preview-window-controls" aria-hidden="true">
            <svg viewBox="0 0 16 16"><path d="M3.5 8h9" /></svg>
            <svg viewBox="0 0 16 16"><rect x="3.5" y="3.5" width="9" height="9" rx="1" /></svg>
            <svg viewBox="0 0 16 16"><path d="m4 4 8 8m0-8-8 8" /></svg>
          </span>
        </div>
      </template>
      <template #sidebar>
        <div class="preview-sidebar">
          <ProfileHeader v-if="sectionId === 'home'" name="示例用户" description="个人工作台" />
          <SearchField v-else-if="sectionId === 'library'" v-model="query" label="筛选预览组件" placeholder="搜索组件" />
          <SidebarNav v-if="groups.length" v-model="selected" :groups="groups" label="预览二级导航" />
          <p v-else class="preview-empty" role="status">没有匹配项</p>
        </div>
      </template>
      <div class="preview-content" aria-live="polite">
        <PageHeading :key="page.id" as="h2" class="zj-enter" :title="page.label" :description="page.description" />
      </div>
    </AppShell>
  </div>
</template>

<style scoped>
.shell-example-frame { container-type: inline-size; }
.shell-example {
  --zj-shell-height: 238px;
  --zj-shell-gap: 10px;
  --zj-shell-content-inset: 9px;
  --zj-shell-toolbar-gap: 4px;
  --zj-sidebar-width: clamp(112px, 33cqi, 190px);
  --zj-gutter-shadow: 0 2px 6px -2px #24242450;
  --zj-rail-shadow: 0 2px 6px -2px #24242450;
}
.preview-toolbar { display: flex; align-items: center; gap: 6px; min-height: 30px; padding-block-start: 2px; }
.preview-window-controls { display: flex; flex: none; gap: 12px; margin-inline-start: auto; color: #343635; }
.preview-window-controls svg { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 1.25; stroke-linecap: round; }
.preview-sidebar { display: grid; gap: 12px; padding: 14px 10px; }
.preview-empty { margin: 0; color: var(--zj-muted); font-size: 12px; }
.preview-content { --zj-heading-size: 20px; height: 100%; padding: clamp(10px, 4cqi, 22px); overflow: auto; }
@container (width < 345px) {
  .shell-example { --zj-shell-gap: 6px; --zj-shell-content-inset: 6px; --zj-sidebar-width: 104px; }
  .preview-sidebar { padding-inline: 7px; }
  .preview-window-controls { gap: 5px; }
}
@container (width < 285px) {
  .preview-window-controls { display: none; }
}
</style>
