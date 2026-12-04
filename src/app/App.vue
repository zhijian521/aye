<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import WindowControls from '../desktop/WindowControls.vue'
import { isDesktopRuntime } from '../desktop/runtime'
import ComponentGallery from '../features/components/ComponentGallery.vue'
import ComponentIndex from '../features/components/ComponentIndex.vue'
import HomePage from '../features/home/HomePage.vue'
import LegacyDashboard from '../features/legacy-home/LegacyDashboard.vue'
import LegacySidebar from '../features/legacy-home/LegacySidebar.vue'
import legacyAvatar from '../features/legacy-home/avatar.png'
import { legacyRailItems } from '../features/legacy-home/examples'
import SettingsPage from '../features/settings/SettingsPage.vue'
import { AppShell, IconRail, ProfileHeader, ReagleIcons, SidebarNav } from '../ui'
import { destinations, railItems, workspaceGroups, workspacePages } from './pages'
import type { WorkspacePageId } from './pages'

const desktop = isDesktopRuntime()
const page = ref<WorkspacePageId>('home')
const galleryOpen = computed(() => page.value === 'components')
const legacyOpen = computed(() => page.value === 'legacy')
const legacyPage = ref('dashboard')
const legacyRail = [...legacyRailItems, { ...workspacePages.home, label: '返回工作台', icon: ReagleIcons.WorkspaceIcon }, workspacePages.components]
const selectedComponent = ref('AppShell')
const workspacePage = ref<HTMLElement>()
const sidebarOpen = ref(true)
const collapseSidebarButton = ref<HTMLButtonElement>()
const expandSidebarButton = ref<HTMLButtonElement>()

function navigate(id: string) {
  if (!Object.hasOwn(workspacePages, id)) return
  if (id === 'legacy') legacyPage.value = 'dashboard'
  page.value = id as WorkspacePageId
}

function selectRailItem(id: string) {
  if (legacyOpen.value && legacyRailItems.some((item) => item.id === id)) {
    legacyPage.value = id
  } else {
    navigate(id)
  }
}

watch([page, legacyPage], () => {
  if (desktop) workspacePage.value?.scrollTo(0, 0)
  else window.scrollTo(0, 0)
  workspacePage.value?.focus({ preventScroll: true })
}, { flush: 'post' })

async function toggleSidebar() {
  sidebarOpen.value = !sidebarOpen.value
  await nextTick()
  const nextButton = sidebarOpen.value ? collapseSidebarButton.value : expandSidebarButton.value
  nextButton?.focus({ preventScroll: true })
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
  <div class="workbench" :class="{ 'is-desktop': desktop, 'is-legacy': legacyOpen }">
    <AppShell class="workspace" :sidebar-open="galleryOpen || sidebarOpen" :keep-sidebar-mounted="desktop">
      <template #rail>
        <IconRail :model-value="legacyOpen ? legacyPage : page" :items="legacyOpen ? legacyRail : railItems" navigation-label="主导航"
          :primary-caption="legacyOpen ? 'REAGLE 2025 NAV' : 'REAGLE WORKBENCH'"
          :settings-caption="legacyOpen ? 'REAGLE SETTINGS' : 'PREFERENCES'"
          settings-label="设置" :settings-active="page === 'settings'" @update:model-value="selectRailItem" @settings="navigate('settings')">
          <template #brand><span class="brand-mark" aria-label="Reagle"><i></i><i></i><i></i></span></template>
        </IconRail>
      </template>
      <template #sidebar>
        <ComponentIndex v-if="galleryOpen" v-model="selectedComponent" />
        <LegacySidebar v-else-if="legacyOpen" v-model="legacyPage" :desktop="desktop" @settings="navigate('settings')">
          <template #toggle>
            <button ref="collapseSidebarButton" type="button" class="sidebar-toggle"
              aria-label="收起侧栏" title="收起侧栏" @click="toggleSidebar">
              <ReagleIcons.SidebarToggleIcon class="rg-icon" aria-hidden="true" />
            </button>
          </template>
        </LegacySidebar>
        <div v-else class="workspace-sidebar rg-enter">
          <ProfileHeader name="Reagle" description="个人工作台">
            <template #actions>
              <button ref="collapseSidebarButton" type="button" class="sidebar-toggle"
                aria-label="收起侧栏" title="收起侧栏" @click="toggleSidebar">
                <ReagleIcons.SidebarToggleIcon class="rg-icon" aria-hidden="true" />
              </button>
            </template>
          </ProfileHeader>
          <SidebarNav label="工作台导航" :model-value="page" :groups="workspaceGroups" @update:model-value="navigate" />
        </div>
      </template>
      <template v-if="desktop" #header>
        <WindowControls>
          <ProfileHeader v-if="!galleryOpen && !sidebarOpen" compact class="toolbar-sidebar rg-enter"
            :name="legacyOpen ? 'John Doe' : 'Reagle'" :avatar="legacyOpen ? legacyAvatar : undefined">
            <template #actions>
              <button ref="expandSidebarButton" type="button" class="sidebar-toggle"
                aria-label="展开侧栏" title="展开侧栏" @click="toggleSidebar">
                <ReagleIcons.SidebarToggleIcon class="rg-icon" aria-hidden="true" />
              </button>
            </template>
          </ProfileHeader>
        </WindowControls>
      </template>
      <div ref="workspacePage" class="workspace-page" role="region" :aria-label="workspacePages[page].label" tabindex="-1">
        <div v-if="!desktop && !galleryOpen && !sidebarOpen" class="web-sidebar-controls">
          <button ref="expandSidebarButton" type="button" class="sidebar-toggle"
            aria-label="展开侧栏" title="展开侧栏" @click="toggleSidebar">
            <ReagleIcons.SidebarToggleIcon class="rg-icon" aria-hidden="true" />
          </button>
        </div>
        <ComponentGallery v-if="page === 'components'" :selected="selectedComponent" />
        <SettingsPage v-else-if="page === 'settings'" v-model:sidebar-open="sidebarOpen" :description="workspacePages.settings.description" />
        <LegacyDashboard v-else-if="legacyOpen" :active-page="legacyPage" />
        <HomePage v-else :description="workspacePages.home.description" :destinations="destinations" @navigate="navigate" />
      </div>
    </AppShell>
  </div>
</template>

<style src="./workbench.css"></style>
