<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import WindowControls from '../desktop/WindowControls.vue'
import { isDesktopRuntime } from '../desktop/runtime'
import ComponentGallery from '../features/components/ComponentGallery.vue'
import ComponentIndex from '../features/components/ComponentIndex.vue'
import LegacyDashboard from '../features/legacy-home/LegacyDashboard.vue'
import LegacySidebar from '../features/legacy-home/LegacySidebar.vue'
import legacyAvatar from '../features/legacy-home/avatar.png'
import OverviewPage from '../features/overview/OverviewPage.vue'
import SettingsPage from '../features/settings/SettingsPage.vue'
import { AppShell, IconRail, ProfileHeader, SidebarNav, ZhijianIcons } from '../ui'
import brandMark from './brand.svg'
import userAvatar from './user-avatar.png'
import { getPageSection, getSidebarGroups, overviewPages, railItems, workspacePages, workspaceSections } from './pages'
import type { WorkspacePageId, WorkspaceSectionId } from './pages'

const desktop = isDesktopRuntime()
const maximized = ref(false)
const page = ref<WorkspacePageId>('home')
const section = computed(() => getPageSection(page.value))
const sidebarGroups = computed(() => getSidebarGroups(section.value))
const overview = computed(() => page.value === 'home' || page.value === 'tools-overview'
  ? overviewPages[page.value] : undefined)
const legacyOpen = computed(() => page.value === 'legacy')
const compactProfile = computed(() => legacyOpen.value
  ? { name: 'John Doe', avatar: legacyAvatar }
  : { name: '执剑', avatar: userAvatar })
const legacyPage = ref('dashboard')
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

function selectSection(id: string) {
  if (!Object.hasOwn(workspaceSections, id)) return
  const nextSection = workspaceSections[id as WorkspaceSectionId]
  sidebarOpen.value = true
  navigate(nextSection.pages[0])
}

watch([page, legacyPage], () => {
  const content = workspacePage.value
  if (!content) return
  if (desktop) {
    content.scrollTo(0, 0)
  } else {
    window.scrollTo(0, 0)
    // On narrow web previews the sidebar can fill an entire viewport above the new page.
    if (content.getBoundingClientRect().top >= window.innerHeight) content.scrollIntoView({ block: 'start' })
  }
  content.focus({ preventScroll: true })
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
  selectSection(event.key === '1' ? 'workbench' : 'tools')
}

onMounted(() => {
  if (desktop) window.addEventListener('keydown', handleDesktopShortcut)
})
onUnmounted(() => window.removeEventListener('keydown', handleDesktopShortcut))
</script>

<template>
  <div class="workbench" :class="{ 'is-desktop': desktop, 'is-maximized': maximized, 'is-legacy': legacyOpen }">
    <AppShell class="workspace" :sidebar-open="sidebarOpen" :keep-sidebar-mounted="desktop">
      <template #rail>
        <IconRail :model-value="section.id" :items="railItems" navigation-label="一级导航" current-kind="location"
          primary-caption="AYE" settings-caption="PREFERENCES"
          settings-label="设置" :settings-active="section.id === 'settings'" @select="selectSection" @settings="selectSection('settings')">
          <template #brand><img :src="brandMark" class="brand-mark" alt="Aye" width="24" height="24" /></template>
        </IconRail>
      </template>
      <template #sidebar>
        <LegacySidebar v-if="legacyOpen" v-model="legacyPage" :desktop="desktop" @settings="selectSection('settings')">
          <template #toggle>
            <button ref="collapseSidebarButton" type="button" class="sidebar-toggle"
              aria-label="收起侧栏" title="收起侧栏" @click="toggleSidebar">
              <ZhijianIcons.SidebarToggleIcon class="zj-icon" aria-hidden="true" />
            </button>
          </template>
        </LegacySidebar>
        <div v-else class="workspace-sidebar">
          <ProfileHeader name="执剑" description="个人工作台" :avatar="userAvatar">
            <template #actions>
              <button ref="collapseSidebarButton" type="button" class="sidebar-toggle"
                aria-label="收起侧栏" title="收起侧栏" @click="toggleSidebar">
                <ZhijianIcons.SidebarToggleIcon class="zj-icon" aria-hidden="true" />
              </button>
            </template>
          </ProfileHeader>
          <SidebarNav :key="section.id" class="zj-enter" :label="`${section.label}二级导航`" :model-value="page"
            :groups="sidebarGroups" @update:model-value="navigate" />
          <ComponentIndex v-if="page === 'components'" v-model="selectedComponent" />
        </div>
      </template>
      <template v-if="desktop" #header>
        <WindowControls v-model:maximized="maximized">
          <ProfileHeader v-if="!sidebarOpen" compact class="toolbar-sidebar zj-enter" v-bind="compactProfile">
            <template #actions>
              <button ref="expandSidebarButton" type="button" class="sidebar-toggle"
                aria-label="展开侧栏" title="展开侧栏" @click="toggleSidebar">
                <ZhijianIcons.SidebarToggleIcon class="zj-icon" aria-hidden="true" />
              </button>
            </template>
          </ProfileHeader>
        </WindowControls>
      </template>
      <div ref="workspacePage" class="workspace-page" role="region" :aria-label="workspacePages[page].label" tabindex="-1">
        <ProfileHeader v-if="!desktop && !sidebarOpen" compact class="web-sidebar-controls zj-enter" v-bind="compactProfile">
          <template #actions>
            <button ref="expandSidebarButton" type="button" class="sidebar-toggle"
              aria-label="展开侧栏" title="展开侧栏" @click="toggleSidebar">
              <ZhijianIcons.SidebarToggleIcon class="zj-icon" aria-hidden="true" />
            </button>
          </template>
        </ProfileHeader>
        <div :key="page" class="workspace-page-content">
          <ComponentGallery v-if="page === 'components'" :selected="selectedComponent" />
          <SettingsPage v-else-if="page === 'settings'" v-model:sidebar-open="sidebarOpen" :description="workspacePages.settings.description" />
          <LegacyDashboard v-else-if="legacyOpen" :active-page="legacyPage" />
          <OverviewPage v-else-if="overview" v-bind="overview" :description="workspacePages[page].description"
            @navigate="navigate" />
        </div>
      </div>
    </AppShell>
  </div>
</template>

<style src="./workbench.css"></style>
