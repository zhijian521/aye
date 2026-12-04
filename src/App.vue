<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { LayoutGrid, Plus, X } from '@lucide/vue'
import { isTauri } from '@tauri-apps/api/core'
import WindowControls from './WindowControls.vue'
import avatar from './assets/avatar.png'
import { SidebarToggleIcon } from './ui/icons'
import { executionRecords, executionTabs, initialDocuments, navigation, railItems } from './demo-data'
import {
  ActionRow, AppShell, DocumentTree, EmptyState, IconRail, MetricCard,
  PageHeading, ProfileHeader, SearchField, SidebarNav, SurfacePanel, Tabs,
} from './ui'
import type { DocumentNode, NavigationItem } from './ui'
import ComponentGallery from './gallery/ComponentGallery.vue'
import ComponentIndex from './gallery/ComponentIndex.vue'

const desktop = isTauri()
const referenceMode = new URLSearchParams(window.location.search).has('reference')
const desktopFrame = desktop && !referenceMode
const page = ref('dashboard')
const galleryOpen = computed(() => page.value === 'components')
const selectedComponent = ref('AppShell')
const workspaceItems: readonly NavigationItem[] = referenceMode ? railItems : [
  ...railItems,
  { id: 'components', label: '组件库', icon: LayoutGrid },
]

const workspacePage = ref<HTMLElement>()
watch(galleryOpen, () => {
  if (desktopFrame) workspacePage.value?.scrollTo(0, 0)
  else window.scrollTo(0, 0)
})

function handleDesktopShortcut(event: KeyboardEvent) {
  if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey || event.isComposing) return
  if (event.key !== '1' && event.key !== '2') return
  event.preventDefault()
  page.value = event.key === '1' ? 'dashboard' : 'components'
}
onMounted(() => {
  if (desktopFrame) window.addEventListener('keydown', handleDesktopShortcut)
})
onUnmounted(() => {
  window.removeEventListener('keydown', handleDesktopShortcut)
})

const sidebarOpen = ref(true)
const collapseSidebarButton = ref<HTMLButtonElement>()
const expandSidebarButton = ref<HTMLButtonElement>()
const profile = { name: 'John Doe', email: 'customerpop@gmail.com', avatar }
const accountOpen = ref(false)
const documentQuery = ref('')
const documents = ref<readonly DocumentNode[]>(initialDocuments)
const selectedFolder = ref('fundamentals')
const expandedFolders = ref<readonly string[]>(['system', 'year'])
let nextFolderId = 1
const addingFolder = ref(false)
const folderName = ref('')
const folderInput = ref<HTMLInputElement>()
const activeTab = ref('workflows')
const executionQuery = ref('')
const reportOpen = ref(false)

const title = computed(() => navigation.flatMap((group) => group.items).find((item) => item.id === page.value)?.label
  ?? railItems.find((item) => item.id === page.value)?.label ?? 'Settings')
const pageDescriptions: Record<string, string> = {
  dashboard: 'All Your Workflows And Permissions In One Place',
  settings: 'Manage your workspace preferences',
}
const description = computed(() => pageDescriptions[page.value])
const visibleRecords = computed(() => {
  const records = executionRecords[activeTab.value] ?? []
  const query = executionQuery.value.trim().toLocaleLowerCase()
  return query ? records.filter((record) => record.toLocaleLowerCase().includes(query)) : records
})

async function toggleAddFolder() {
  addingFolder.value = !addingFolder.value
  if (addingFolder.value) {
    await nextTick()
    folderInput.value?.focus()
  }
}

function addFolder() {
  const label = folderName.value.trim()
  if (!label) return
  const id = `document-${nextFolderId++}`
  documents.value = [...documents.value, { id, label, count: 0 }]
  selectedFolder.value = id
  documentQuery.value = ''
  folderName.value = ''
  addingFolder.value = false
}

async function setDesktopSidebar(open: boolean) {
  sidebarOpen.value = open
  accountOpen.value = false
  await nextTick()
  const nextButton = open ? collapseSidebarButton.value : expandSidebarButton.value
  nextButton?.focus({ preventScroll: true })
}

function openSettings() {
  page.value = 'settings'
  accountOpen.value = false
}
</script>

<template>
  <div class="preview" :class="{ 'is-reference': referenceMode, 'is-desktop': desktopFrame }">
    <AppShell class="workspace" :sidebar-open="galleryOpen || sidebarOpen" :keep-sidebar-mounted="desktopFrame">
      <template #rail>
        <IconRail v-model="page" :items="workspaceItems" primary-caption="REAGLE 2025 NAV" settings-caption="REAGLE SETTINGS" @settings="openSettings">
          <template #brand><span class="brand-mark" aria-label="Reagle"><i></i><i></i><i></i></span></template>
        </IconRail>
      </template>
      <template #sidebar>
        <ComponentIndex v-if="galleryOpen" v-model="selectedComponent" />
        <div v-else class="workspace-sidebar rg-enter">
          <div v-if="!desktopFrame" class="window-header">
            <div class="window-lights" aria-hidden="true"><i></i><i></i><i></i></div>
            <button class="sidebar-toggle" type="button" aria-label="Hide sidebar" @click="sidebarOpen = false">
              <SidebarToggleIcon class="rg-icon" aria-hidden="true" />
            </button>
          </div>
          <ProfileHeader class="workspace-profile" v-bind="profile"
            :menu-open="accountOpen" @toggle="accountOpen = !accountOpen" @keydown.esc="accountOpen = false">
            <template v-if="desktopFrame" #actions>
              <button ref="collapseSidebarButton" type="button" class="sidebar-toggle desktop-sidebar-toggle"
                aria-label="Hide sidebar" title="收起侧栏" @click="setDesktopSidebar(false)">
                <SidebarToggleIcon class="rg-icon" aria-hidden="true" />
              </button>
            </template>
            <template #menu>
              <SurfacePanel v-if="accountOpen" class="profile-menu rg-enter" variant="glass">
                <button type="button" @click="openSettings">Account settings</button>
              </SurfacePanel>
            </template>
          </ProfileHeader>
          <SidebarNav v-model="page" :groups="navigation" class="workspace-nav" />
          <section class="documents" aria-labelledby="documents-title">
            <header class="documents-header">
              <h2 id="documents-title">Documents</h2>
              <button type="button" class="add-folder" :aria-expanded="addingFolder"
                :aria-label="addingFolder ? 'Close folder form' : 'Add folder'" @click="toggleAddFolder">
                <X v-if="addingFolder" class="rg-icon" aria-hidden="true" />
                <Plus v-else class="rg-icon" aria-hidden="true" />
              </button>
            </header>
            <form v-if="addingFolder" class="folder-form rg-enter" @submit.prevent="addFolder" @keydown.esc="addingFolder = false">
              <input ref="folderInput" v-model="folderName" maxlength="80" placeholder="Folder name" aria-label="Folder name" required />
              <button type="submit">Add</button>
            </form>
            <SearchField v-model="documentQuery" label="Search documents" />
            <DocumentTree v-model="selectedFolder" v-model:expanded="expandedFolders" :nodes="documents" :query="documentQuery" />
          </section>
        </div>
      </template>
      <template v-if="desktopFrame" #header>
        <WindowControls>
          <ProfileHeader v-if="!galleryOpen && !sidebarOpen" compact class="toolbar-sidebar" :name="profile.name" :avatar="profile.avatar">
            <template #actions>
              <button ref="expandSidebarButton" type="button" class="sidebar-toggle desktop-sidebar-toggle"
                aria-label="Show sidebar" title="展开侧栏" @click="setDesktopSidebar(true)">
                <SidebarToggleIcon class="rg-icon" aria-hidden="true" />
              </button>
            </template>
          </ProfileHeader>
        </WindowControls>
      </template>
      <div ref="workspacePage" class="workspace-page">
        <ComponentGallery v-if="galleryOpen" :selected="selectedComponent" />
        <div v-else class="dashboard-content">
          <button v-if="!desktopFrame && !sidebarOpen" type="button" class="sidebar-toggle restore-sidebar" aria-label="Show sidebar" @click="sidebarOpen = true">
            <SidebarToggleIcon class="rg-icon" aria-hidden="true" />
          </button>
          <PageHeading :key="page" class="dashboard-header rg-enter" :title="title" :description="description" />
          <template v-if="page === 'dashboard'">
            <div class="dashboard-overview rg-enter">
              <MetricCard label="Executions" :value="340" change="204%" />
              <ActionRow class="report-link" :label="reportOpen ? 'Hide Report' : 'See Report'"
                :aria-expanded="reportOpen" aria-controls="execution-report" @click="reportOpen = !reportOpen" />
              <Transition name="rg-reveal">
                <div v-show="reportOpen" id="execution-report" class="rg-reveal" :inert="!reportOpen">
                  <div class="rg-reveal-inner">
                    <SurfacePanel class="report-details" variant="quiet">
                      <dl><div><dt>Total executions</dt><dd>340</dd></div><div><dt>Change</dt><dd>+204%</dd></div></dl>
                    </SurfacePanel>
                  </div>
                </div>
              </Transition>
            </div>
            <section class="execution-section rg-enter" aria-labelledby="executions-title">
              <h2 id="executions-title">Executions</h2>
              <Tabs v-model="activeTab" :items="executionTabs" label="Execution views" v-slot="{ active }">
                <SearchField v-model="executionQuery" label="Search executions" variant="outline" class="execution-search" />
                <SurfacePanel class="execution-panel" corners>
                  <EmptyState v-if="active.id === 'workflows' && !executionQuery.trim()" class="rg-enter"
                    title="Workflow activity will appear here." description="Use search to find a workflow." />
                  <ul v-else-if="visibleRecords.length" :key="active.id" class="record-list rg-enter" :aria-label="active.label">
                    <li v-for="record in visibleRecords" :key="record">{{ record }}</li>
                  </ul>
                  <EmptyState v-else class="rg-enter" title="No matching results" role="status" />
                </SurfacePanel>
              </Tabs>
            </section>
          </template>
          <SurfacePanel v-else-if="page === 'settings'" as="section" class="secondary-panel rg-enter" variant="quiet" aria-label="Workspace preferences">
            <label><input v-model="sidebarOpen" type="checkbox" /> Show workspace sidebar</label>
          </SurfacePanel>
          <SurfacePanel v-else :key="page" as="section" class="secondary-panel rg-enter" variant="quiet" :aria-label="title">
            <EmptyState title="No items yet" />
          </SurfacePanel>
        </div>
      </div>
    </AppShell>
    <div v-if="referenceMode" class="reference-fade" aria-hidden="true"></div>
  </div>
</template>

<style src="./preview.css"></style>
