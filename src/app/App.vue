<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'

import WindowControls from '../desktop/WindowControls.vue'
import { isDesktopRuntime } from '../desktop/runtime'
import { AppShell, IconRail, ProfileHeader, SidebarNav, SidebarToggle } from '../ui'
import brandMark from './brand.svg'
import { createWorkspacePages } from './pages'
import type { WorkspacePage } from './pages'
import userAvatar from './user-avatar.png'

const desktop = isDesktopRuntime()
const maximized = ref(false)
const sidebarOpen = ref(true)
const shell = useTemplateRef('shell')
const workspacePage = useTemplateRef<HTMLElement>('workspacePage')
const profile = { name: '执剑', avatar: userAvatar }

const { pages, railItems, settingsItem, homeDestinations, desktopShortcuts, isPageId } = createWorkspacePages({
  desktop, navigate, sidebarOpen,
})
const page = ref<keyof typeof pages>('home')
const activePage = computed<WorkspacePage>(() => pages[page.value])
const standardSidebar = computed(() => {
  const { sidebar, label, icon } = activePage.value
  if (typeof sidebar === 'function') return
  return { label: sidebar.label, groups: [{ label: sidebar.group, items: [{ id: page.value, label, icon }] }] }
})

const renderContent = () => activePage.value.content({ description: activePage.value.description, homeDestinations })

function navigate(id: string) {
  if (!isPageId(id)) return
  sidebarOpen.value = true
  const target: WorkspacePage = pages[id]
  const { subpage } = target
  if (subpage?.resetOnEntry !== undefined) subpage.selected.value = subpage.resetOnEntry
  page.value = id
}

function openSettings() {
  if (settingsItem) navigate(settingsItem.id)
}

function revealPage(content: HTMLElement) {
  if (desktop) {
    content.scrollTo(0, 0)
  } else {
    window.scrollTo(0, 0)
    // 窄窗口的堆叠侧栏可以占满内容上方的视口。
    if (content.getBoundingClientRect().top >= window.innerHeight) content.scrollIntoView({ block: 'start' })
  }
  content.focus({ preventScroll: true })
}

watch([page, () => activePage.value.subpage?.selected.value], ([nextPage], [previousPage]) => {
  const content = workspacePage.value
  if (!content) return
  if (nextPage !== previousPage) {
    if (desktop) shell.value?.scrollSidebarToTop()
    revealPage(content)
    return
  }
  if (activePage.value.subpage?.revealOnSelection) {
    revealPage(content)
  } else if (desktop) {
    content.scrollTo(0, 0)
  } else if (content.getBoundingClientRect().top >= window.innerHeight) {
    revealPage(content)
  }
}, { flush: 'post' })

function handleDesktopShortcut(event: KeyboardEvent) {
  if (event.defaultPrevented || !event.ctrlKey || event.altKey || event.shiftKey || event.metaKey || event.isComposing) return
  const id = desktopShortcuts.get(event.key)
  if (!id) return
  event.preventDefault()
  navigate(id)
}

onMounted(() => {
  if (desktop) window.addEventListener('keydown', handleDesktopShortcut)
})
onUnmounted(() => window.removeEventListener('keydown', handleDesktopShortcut))
</script>

<template>
  <div class="workbench" :class="{ 'is-desktop': desktop, 'is-maximized': maximized, 'is-legacy': activePage.legacyLayout }">
    <AppShell ref="shell" class="workspace" :header-placement="desktop ? 'content' : 'full'" :sidebar-open="sidebarOpen" keep-sidebar-mounted>
      <template #rail>
        <IconRail :model-value="page" :items="railItems" navigation-label="一级导航" current-kind="location"
          primary-caption="AYE" :settings-caption="settingsItem ? 'PREFERENCES' : undefined" :show-settings="Boolean(settingsItem)"
          :settings-label="settingsItem?.label" :settings-active="page === settingsItem?.id" @select="navigate" @settings="openSettings">
          <template #brand><img :src="brandMark" class="brand-mark" alt="Aye" width="24" height="24" /></template>
        </IconRail>
      </template>
      <template #sidebar>
        <component v-if="typeof activePage.sidebar === 'function'" :is="activePage.sidebar" :key="page" />
        <div v-else-if="standardSidebar" class="workspace-sidebar">
          <ProfileHeader v-if="activePage.showProfile" v-bind="profile" description="个人工作台" />
          <SidebarNav :key="page" class="zj-enter" :label="standardSidebar.label" :model-value="page"
            :groups="standardSidebar.groups" @update:model-value="navigate" />
        </div>
      </template>
      <template #header>
        <div class="workspace-toolbar">
          <SidebarToggle :expanded="sidebarOpen" expand-label="展开侧栏" collapse-label="收起侧栏" @toggle="sidebarOpen = !sidebarOpen" />
          <ProfileHeader v-if="activePage.showProfile && !sidebarOpen" compact class="zj-enter" v-bind="profile" />
          <WindowControls v-if="desktop" v-model:maximized="maximized" />
        </div>
      </template>
      <div ref="workspacePage" class="workspace-page" role="region" :aria-label="activePage.label" tabindex="-1">
        <div :key="page" class="workspace-page-content">
          <component :is="renderContent" />
        </div>
      </div>
    </AppShell>
  </div>
</template>

<style src="./workbench.css"></style>
