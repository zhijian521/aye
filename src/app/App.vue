<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'

import WindowControls from '../desktop/WindowControls.vue'
import { isDesktopRuntime } from '../desktop/runtime'
import { createAlarms } from '../features/fantasy-assistant/tools/alarms'
import { AppShell, Button, IconRail, ProfileHeader, SidebarNav, SidebarToggle } from '../ui'
import type { RailFlyoutMenu } from '../ui'
import brandMark from './brand.svg'
import { createWorkspacePages } from './pages'
import type { WorkspacePage } from './pages'
import userAvatar from './user-avatar.png'

const desktop = isDesktopRuntime()
const alarms = createAlarms()
const alarmNotice = alarms.notice
let alarmTimer: ReturnType<typeof setInterval> | undefined
const maximized = ref(false)
const sidebarOpen = ref(true)
const shell = useTemplateRef('shell')
const workspacePage = useTemplateRef<HTMLElement>('workspacePage')
const profile = { name: '执剑', avatar: userAvatar }

const { pages, railItems, settingsItem, homeDestinations, desktopShortcuts, isPageId } = createWorkspacePages({
  desktop, navigate, sidebarOpen, alarms,
})
const page = ref<keyof typeof pages>('home')
const activePage = computed<WorkspacePage>(() => pages[page.value])
const selectedSidebarItem = computed(() => activePage.value.subpage?.selected.value ?? page.value)
const contentLabel = computed(() => {
  const { sidebar, label } = activePage.value
  if (sidebar.render) return label
  return sidebar.groups.flatMap(({ items }) => items).find(({ id }) => id === selectedSidebarItem.value)?.label ?? label
})
const railFlyouts = computed<Readonly<Record<string, RailFlyoutMenu>> | undefined>(() => {
  if (sidebarOpen.value) return
  return Object.fromEntries(Object.entries<WorkspacePage>(pages).map(([id, { label, entryLabel, sidebar }]) => [id, {
    title: entryLabel ?? label,
    groups: sidebar.groups,
    selected: id === page.value ? selectedSidebarItem.value : undefined,
  }]))
})
const renderContent = () => activePage.value.content({
  label: contentLabel.value, description: activePage.value.description, homeDestinations,
})

function selectSidebarItem(id: string) {
  const { subpage } = activePage.value
  if (subpage) subpage.selected.value = id
  else navigate(id)
}

function activatePage(id: keyof typeof pages, childId?: string) {
  const { subpage }: WorkspacePage = pages[id]
  const selected = childId ?? subpage?.resetOnEntry
  if (subpage && selected !== undefined) subpage.selected.value = selected
  page.value = id
}

function navigate(id: string) {
  if (!isPageId(id)) return
  sidebarOpen.value = true
  activatePage(id)
}

async function selectRail(id: string, childId?: string) {
  if (!isPageId(id)) return
  if (sidebarOpen.value) {
    navigate(id)
    return
  }
  const samePage = page.value === id
  activatePage(id, childId ?? pages[id].sidebar.groups[0]?.items[0]?.id)
  if (samePage) {
    await nextTick()
    if (workspacePage.value) revealPage(workspacePage.value)
  }
}

function openSettings(childId?: string) {
  if (settingsItem) void selectRail(settingsItem.id, childId)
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
  if (document.querySelector('dialog:modal')) return
  const id = desktopShortcuts.get(event.key)
  if (!id) return
  event.preventDefault()
  navigate(id)
}

onMounted(() => {
  if (desktop) window.addEventListener('keydown', handleDesktopShortcut)
  alarms.tick()
  alarmTimer = setInterval(alarms.tick, 1_000)
  document.addEventListener('visibilitychange', alarms.tick)
})
onUnmounted(() => {
  window.removeEventListener('keydown', handleDesktopShortcut)
  document.removeEventListener('visibilitychange', alarms.tick)
  clearInterval(alarmTimer)
})
</script>

<template>
  <div class="workbench" :class="{ 'is-desktop': desktop, 'is-maximized': maximized, 'is-legacy': activePage.legacyLayout }">
    <AppShell ref="shell" class="workspace" :header-placement="desktop ? 'content' : 'full'" :sidebar-open="sidebarOpen" keep-sidebar-mounted>
      <template #rail>
        <IconRail :model-value="page" :items="railItems" navigation-label="一级导航" current-kind="location"
          primary-caption="AYE" :settings-caption="settingsItem ? 'PREFERENCES' : undefined" :show-settings="Boolean(settingsItem)"
          :settings-label="settingsItem?.label" :settings-active="page === settingsItem?.id"
          :flyouts="railFlyouts" :settings-flyout="settingsItem ? railFlyouts?.[settingsItem.id] : undefined"
          @select="selectRail" @subselect="selectRail" @settings="openSettings()" @settings-subselect="openSettings">
          <template #brand><img :src="brandMark" class="brand-mark" alt="Aye" width="24" height="24" /></template>
        </IconRail>
      </template>
      <template #sidebar>
        <div class="workspace-sidebar-frame">
          <h2 v-if="page !== 'home'" class="workspace-sidebar-title">{{ activePage.entryLabel ?? activePage.label }}</h2>
          <component v-if="activePage.sidebar.render" :is="activePage.sidebar.render" :key="page" />
          <div v-else class="workspace-sidebar">
            <ProfileHeader v-if="activePage.showProfile" v-bind="profile" description="个人工作台" />
            <SidebarNav :key="page" class="zj-enter" :label="activePage.sidebar.label" :model-value="selectedSidebarItem"
              :groups="activePage.sidebar.groups" @update:model-value="selectSidebarItem" />
          </div>
        </div>
      </template>
      <template #header>
        <div class="workspace-toolbar">
          <SidebarToggle :expanded="sidebarOpen" expand-label="展开侧栏" collapse-label="收起侧栏" @toggle="sidebarOpen = !sidebarOpen" />
          <ProfileHeader v-if="activePage.showProfile && !sidebarOpen" compact class="zj-enter" v-bind="profile" />
          <WindowControls v-if="desktop" v-model:maximized="maximized" />
        </div>
      </template>
      <div ref="workspacePage" class="workspace-page" role="region" :aria-label="contentLabel" tabindex="-1">
        <div v-if="alarmNotice" class="workspace-alarm-notice">
          <span role="status">{{ alarmNotice }}</span>
          <Button aria-label="关闭闹钟提醒横幅" @click="alarmNotice = ''">关闭</Button>
        </div>
        <div :key="page" class="workspace-page-content">
          <component :is="renderContent" />
        </div>
      </div>
    </AppShell>
  </div>
</template>

<style src="./workbench.css"></style>
