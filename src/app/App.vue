<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import WindowControls from '../desktop/WindowControls.vue'
import { isDesktopRuntime } from '../desktop/runtime'
import ComponentGallery from '../features/components/ComponentGallery.vue'
import ComponentIndex from '../features/components/ComponentIndex.vue'
import { componentCatalog } from '../features/components/catalog'
import LegacyDashboard from '../features/legacy-home/LegacyDashboard.vue'
import LegacySidebar from '../features/legacy-home/LegacySidebar.vue'
import SettingsPage from '../features/settings/SettingsPage.vue'
import WorkbenchHome from '../features/workbench/WorkbenchHome.vue'
import { AppShell, IconRail, ProfileHeader, SidebarNav, SidebarToggle } from '../ui'
import brandMark from './brand.svg'
import { homeDestinations, railItems, sidebarGroups, workspacePages } from './pages'
import type { WorkspacePageId } from './pages'
import userAvatar from './user-avatar.png'

const desktop = isDesktopRuntime()
const maximized = ref(false)
const page = ref<WorkspacePageId>('home')
const isHome = computed(() => page.value === 'home')
const legacyOpen = computed(() => page.value === 'legacy')
const profile = { name: '执剑', avatar: userAvatar }
const legacyPage = ref('dashboard')
const selectedComponent = ref<string>(componentCatalog[0].id)
const workspacePage = ref<HTMLElement>()
const sidebarOpen = ref(true)

function navigate(id: string) {
  if (!Object.hasOwn(workspacePages, id)) return
  sidebarOpen.value = true
  if (id === 'legacy') legacyPage.value = 'dashboard'
  page.value = id as WorkspacePageId
}

function revealPage() {
  const content = workspacePage.value
  if (!content) return
  if (desktop) {
    content.scrollTo(0, 0)
  } else {
    window.scrollTo(0, 0)
    // A stacked sidebar can fill the viewport before the selected page.
    if (content.getBoundingClientRect().top >= window.innerHeight) content.scrollIntoView({ block: 'start' })
  }
  content.focus({ preventScroll: true })
}

watch([page, legacyPage], ([nextPage], [previousPage]) => {
  if (desktop && nextPage !== previousPage) {
    workspacePage.value?.closest('.shell-window')?.querySelector('.shell-sidebar')?.scrollTo(0, 0)
  }
  revealPage()
}, { flush: 'post' })
watch(selectedComponent, () => {
  const content = workspacePage.value
  if (!content || page.value !== 'components') return
  if (desktop) {
    content.scrollTo(0, 0)
  } else if (content.getBoundingClientRect().top >= window.innerHeight) {
    revealPage()
  }
}, { flush: 'post' })

function toggleSidebar() {
  sidebarOpen.value = !sidebarOpen.value
}

function handleDesktopShortcut(event: KeyboardEvent) {
  if (event.defaultPrevented || !event.ctrlKey || event.altKey || event.shiftKey || event.metaKey || event.isComposing) return
  if (event.key !== '1' && event.key !== '2') return
  event.preventDefault()
  navigate(event.key === '1' ? 'home' : 'components')
}

onMounted(() => {
  if (desktop) window.addEventListener('keydown', handleDesktopShortcut)
})
onUnmounted(() => window.removeEventListener('keydown', handleDesktopShortcut))
</script>

<template>
  <div class="workbench" :class="{ 'is-desktop': desktop, 'is-maximized': maximized, 'is-legacy': legacyOpen }">
    <AppShell class="workspace" :header-placement="desktop ? 'content' : 'full'" :sidebar-open="sidebarOpen" keep-sidebar-mounted>
      <template #rail>
        <IconRail :model-value="page" :items="railItems" navigation-label="一级导航" current-kind="location"
          primary-caption="AYE" settings-caption="PREFERENCES"
          settings-label="设置" :settings-active="page === 'settings'" @select="navigate" @settings="navigate('settings')">
          <template #brand><img :src="brandMark" class="brand-mark" alt="Aye" width="24" height="24" /></template>
        </IconRail>
      </template>
      <template #sidebar>
        <LegacySidebar v-if="legacyOpen" v-model="legacyPage" :desktop="desktop" />
        <ComponentIndex v-else-if="page === 'components'" v-model="selectedComponent" class="workspace-sidebar" />
        <div v-else class="workspace-sidebar">
          <ProfileHeader v-if="isHome" v-bind="profile" description="个人工作台" />
          <SidebarNav :key="page" class="zj-enter" :label="isHome ? '工作台二级导航' : '设置二级导航'" :model-value="page"
            :groups="sidebarGroups[isHome ? 'home' : 'settings']" @update:model-value="navigate" />
        </div>
      </template>
      <template #header>
        <div class="workspace-toolbar">
          <SidebarToggle :expanded="sidebarOpen" expand-label="展开侧栏" collapse-label="收起侧栏" @toggle="toggleSidebar" />
          <ProfileHeader v-if="isHome && !sidebarOpen" compact class="zj-enter" v-bind="profile" />
          <WindowControls v-if="desktop" v-model:maximized="maximized" />
        </div>
      </template>
      <div ref="workspacePage" class="workspace-page" role="region" :aria-label="workspacePages[page].label" tabindex="-1">
        <div :key="page" class="workspace-page-content">
          <ComponentGallery v-if="page === 'components'" :selected="selectedComponent" />
          <SettingsPage v-else-if="page === 'settings'" v-model:sidebar-open="sidebarOpen" :description="workspacePages.settings.description" />
          <LegacyDashboard v-else-if="legacyOpen" :active-page="legacyPage" />
          <WorkbenchHome v-else :description="workspacePages.home.description" :destinations="homeDestinations" @navigate="navigate" />
        </div>
      </div>
    </AppShell>
  </div>
</template>

<style src="./workbench.css"></style>
