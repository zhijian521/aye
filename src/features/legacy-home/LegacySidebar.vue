<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { Plus, X } from '@lucide/vue'
import { DocumentTree, ProfileHeader, SearchField, SidebarNav, SurfacePanel } from '../../ui'
import type { DocumentNode } from '../../ui'
import { initialDocuments, legacyNavigation } from './examples'
import avatar from './avatar.png'

defineProps<{ desktop: boolean }>()
const page = defineModel<string>({ required: true })
const emit = defineEmits<{ settings: [] }>()
const accountOpen = ref(false)
const documentQuery = ref('')
const documents = ref<readonly DocumentNode[]>(initialDocuments)
const selectedFolder = ref('fundamentals')
const expandedFolders = ref<readonly string[]>(['system', 'year'])
let nextFolderId = 1
const addingFolder = ref(false)
const folderName = ref('')
const folderInput = ref<HTMLInputElement>()
const addFolderButton = ref<HTMLButtonElement>()

async function setAddingFolder(open: boolean) {
  addingFolder.value = open
  await nextTick()
  if (open) folderInput.value?.focus()
  else addFolderButton.value?.focus()
}

function addFolder() {
  const label = folderName.value.trim()
  if (!label) return
  const id = `document-${nextFolderId++}`
  documents.value = [...documents.value, { id, label, count: 0 }]
  selectedFolder.value = id
  documentQuery.value = ''
  folderName.value = ''
  void setAddingFolder(false)
}
</script>

<template>
  <div class="legacy-sidebar rg-enter" :class="{ 'is-native': desktop }" lang="en">
    <div v-if="!desktop" class="window-lights" aria-hidden="true"><i></i><i></i><i></i></div>
    <ProfileHeader class="legacy-profile" name="John Doe" email="john.doe@example.com" :avatar="avatar"
      :menu-open="accountOpen" @toggle="accountOpen = !accountOpen" @keydown.esc="accountOpen = false">
      <template #actions><slot name="toggle" /></template>
      <template #menu>
        <SurfacePanel v-if="accountOpen" class="profile-menu rg-enter" variant="glass">
          <button type="button" @click="emit('settings')">Workspace settings</button>
        </SurfacePanel>
      </template>
    </ProfileHeader>
    <SidebarNav v-model="page" :groups="legacyNavigation" class="legacy-nav" />
    <section class="documents" aria-labelledby="legacy-documents-title">
      <header class="documents-header">
        <h2 id="legacy-documents-title">Documents</h2>
        <button ref="addFolderButton" type="button" class="add-folder" :aria-expanded="addingFolder"
          :aria-label="addingFolder ? 'Close folder form' : 'Add folder'" @click="setAddingFolder(!addingFolder)">
          <X v-if="addingFolder" class="rg-icon" aria-hidden="true" />
          <Plus v-else class="rg-icon" aria-hidden="true" />
        </button>
      </header>
      <form v-if="addingFolder" class="folder-form rg-enter" @submit.prevent="addFolder" @keydown.esc.prevent="setAddingFolder(false)">
        <input ref="folderInput" v-model="folderName" maxlength="80" placeholder="Folder name" aria-label="Folder name" required />
        <button type="submit">Add</button>
      </form>
      <SearchField v-model="documentQuery" label="Search documents" />
      <DocumentTree v-model="selectedFolder" v-model:expanded="expandedFolders" :nodes="documents" :query="documentQuery" />
    </section>
  </div>
</template>

<style scoped>
.legacy-sidebar { min-height: 100%; display: flex; flex-direction: column; padding: 18.5px 19px 19px 21.5px; }
.legacy-sidebar.is-native { padding-top: 28.5px; }
.window-lights { display: flex; align-items: center; gap: 5px; min-height: 13px; margin-bottom: 19px; }
.window-lights i {
  --light: #bc666e;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: radial-gradient(circle at 34% 23%, #ffffff9c, transparent 39%), linear-gradient(140deg, #363636 0%, var(--light) 44%, #d9dcd7 85%);
  box-shadow: inset 0 1px 1px #2d2d2d5c, 0 1px 2px #ffffff53;
}
.window-lights i:nth-child(2) { --light: #c4aa64; }
.window-lights i:nth-child(3) { --light: #61ad98; }
.legacy-profile { margin-left: 1px; }
.profile-menu { --rg-panel-position: absolute; z-index: 1; top: 35px; left: 0; white-space: nowrap; --rg-panel-padding: 8px; --rg-panel-radius: 8px; --rg-panel-background: #b6b6b6; }
.legacy-nav { margin-top: 18px; margin-bottom: 37px; }
.documents { margin-top: auto; border-top: 1px solid var(--rg-border); box-shadow: inset var(--rg-rule); padding-top: 14px; }
.documents-header { display: flex; align-items: center; justify-content: space-between; min-height: 19px; margin-bottom: 12.5px; }
.documents-header h2 { margin: 0; color: var(--rg-muted); font-size: 12px; }
.add-folder { display: grid; place-items: center; width: 16px; height: 16px; padding: 0; border-radius: 50%; border: 1px dotted #65656585; background: none; }
.add-folder:hover { background: #ffffff34; }
.add-folder .rg-icon { width: 12px; height: 12px; }
.documents .document-tree { margin-top: 7.5px; }
.folder-form { display: flex; gap: 6px; margin-bottom: 8px; }
.folder-form input, .folder-form button { min-width: 0; padding: 5px 7px; border: 1px solid var(--rg-border); border-radius: 6px; background: #ffffff36; }
.folder-form input { flex: 1; }
@media (max-width: 760px) {
  .legacy-nav { margin-bottom: 20px; }
  .legacy-sidebar { padding-inline: 14px; }
}
</style>
