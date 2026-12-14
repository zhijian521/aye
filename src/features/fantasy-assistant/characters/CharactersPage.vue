<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'

import type { CharacterAsset, CharacterProfile, CharacterStore } from '../../../contracts/characters'
import type { EconomyStore } from '../../../contracts/economy'
import { t } from '../../../localization'
import { Button, ConfirmDialog, createMessageQueue, Dialog, MessageHost, PageHeading, SurfacePanel, Tabs } from '../../../ui'
import { ArchiveIcon, PlusIcon } from '../../../ui/icons'
import EconomyPage from '../economy/EconomyPage.vue'
import CharacterHeader from './CharacterHeader.vue'
import CharacterRoster from './CharacterRoster.vue'
import { lastCharacter, profileLabel, rememberCharacter } from './roster'
import CharacterEquipmentBoard from './CharacterEquipmentBoard.vue'
import CharacterEditor from './CharacterEditor.vue'
import CharacterHistory from './CharacterHistory.vue'
import CharacterShare from './CharacterShare.vue'
import { assetSummary, type AssetGroup } from './assets'
import CharacterPetCard from './CharacterPetCard.vue'
import type { OcrEngine } from '../../../contracts/ocr'
import CharacterMetrics from './CharacterMetrics.vue'

const props = defineProps<{ title: string; store?: CharacterStore; engine?: OcrEngine; economy?: EconomyStore }>()
const profiles = shallowRef<CharacterProfile[]>([])
const roles = computed(() => profiles.value.map(p => p.draft))
const selected = ref('')
const profile = computed(() => profiles.value.find(p => p.draft.id === selected.value))
const messages = createMessageQueue()
const confirmOpen = ref(false)
const removing = ref(false)
const actionError = ref('')
const page = ref<HTMLElement>()
watch(selected, rememberCharacter)
const warehouseOpen = ref(false)
const warehouseBusy = ref(false)
const cardPanes = ref<Record<string, string>>({})
const editor = ref<InstanceType<typeof CharacterEditor>>()
const loading = ref(false)
const loadError = ref('')
const saving = ref(false)
const assetOpen = ref(false)
const selectedAsset = shallowRef<{ profile: CharacterProfile; asset: CharacterAsset; pane: AssetGroup }>()
const historyOpen = ref(false)
const shareOpen = ref(false)
const panes = computed(() => [
  { id: 'attrs', label: t('fantasy.roster.attributes') }, { id: 'school', label: t('fantasy.roster.schoolSkills') },
  { id: 'assist', label: t('fantasy.roster.assist') }, { id: 'training', label: t('fantasy.roster.training') },
  { id: 'equipment', label: t('fantasy.roster.equipment') }, { id: 'pets', label: t('fantasy.roster.pets') },
])

async function load() {
  if (!props.store) return
  loading.value = true
  loadError.value = ''
  try {
    profiles.value = await props.store.list()
    const previous = lastCharacter()
    selected.value = roles.value.find(role => role.id === previous)?.id ?? roles.value.find(role => !role.archived)?.id ?? roles.value[0]?.id ?? ''
  } catch {
    loadError.value = t('fantasy.link.readError')
  } finally {
    loading.value = false
  }
}

function onSaved(saved: CharacterProfile) {
  const id = saved.draft.id
  const exists = profiles.value.some(p => p.draft.id === id)
  profiles.value = exists ? profiles.value.map(p => p.draft.id === id ? saved : p) : [saved, ...profiles.value]
  selected.value = id
  messages.success(t('fantasy.roster.saved'))
}

function inspect(profile: CharacterProfile, asset: CharacterAsset, pane: AssetGroup) {
  selectedAsset.value = { profile, asset, pane }
  assetOpen.value = true
}

async function editSelectedAsset() {
  const selected = selectedAsset.value
  if (!selected) return
  const { profile, asset, pane } = selected
  assetOpen.value = false
  await nextTick()
  editor.value?.editItem(profile, pane, profile.draft[pane].indexOf(asset))
}

function requestAction(remove: boolean) {
  removing.value = remove
  actionError.value = ''
  confirmOpen.value = true
}

async function changeStatus() {
  if (!props.store || !profile.value || saving.value) return
  const { draft, revision } = profile.value
  saving.value = true
  actionError.value = ''
  try {
    if (removing.value) {
      await props.store.removeArchived(draft.id, revision)
      profiles.value = profiles.value.filter(p => p.draft.id !== draft.id)
      delete cardPanes.value[draft.id]
      selected.value = roles.value.find(r => r.archived)?.id ?? roles.value[0]?.id ?? ''
      messages.success(t('fantasy.roster.removed'))
    } else {
      const saved = await props.store.save({ ...draft, archived: !draft.archived }, revision)
      profiles.value = profiles.value.map(p => p.draft.id === draft.id ? saved : p)
      messages.success(t(saved.draft.archived ? 'fantasy.roster.archived' : 'fantasy.roster.restored'))
    }
    confirmOpen.value = false
    await nextTick()
    focusAfterAction()
  } catch (error) {
    actionError.value = t(error === 'character-referenced' ? 'fantasy.roster.referenced' : error === 'revision-conflict' ? 'fantasy.roster.conflict' : 'fantasy.roster.failed')
  } finally {
    saving.value = false
  }
}

function focusAfterAction() {
  if (document.activeElement === document.body) {
    const target = page.value?.querySelector<HTMLElement>('.roster-track input:checked') ?? page.value?.querySelector<HTMLElement>('.add-character')
    target?.focus({ preventScroll: true })
  }
}

onMounted(load)
</script>

<template>
  <div ref="page" class="character-page">
    <MessageHost :queue="messages" />
    <PageHeading :title="title">
      <template v-if="store" #actions>
        <Button v-if="economy" aria-haspopup="dialog" @click="warehouseOpen = true"><template #icon><ArchiveIcon class="zj-icon" /></template>{{ t('fantasy.roster.warehouse') }}</Button>
        <Button class="add-character" variant="primary" :disabled="loading || !!loadError" aria-haspopup="dialog" @click="editor?.openEditor()"><template #icon><PlusIcon class="zj-icon" /></template>{{ t('fantasy.roster.add') }}</Button>
      </template>
    </PageHeading>
    <SurfacePanel v-if="!store" as="section" variant="quiet" class="character-panel">{{ t('fantasy.roster.desktop') }}</SurfacePanel>
    <template v-else>
      <p v-if="loadError" role="alert">{{ loadError }} <Button size="sm" @click="load">{{ t('common.retry') }}</Button></p>
      <p v-else-if="loading" role="status">{{ t('fantasy.link.loading') }}</p>
      <SurfacePanel v-else-if="!profile" variant="quiet" class="character-panel">{{ t('fantasy.roster.empty') }}</SurfacePanel>
      <template v-else>
        <CharacterRoster v-model="selected" :roles="roles" />
        <SurfacePanel as="section" variant="raised" class="character-panel" :aria-label="t('fantasy.roster.region', { name: profile.draft.name })">
          <CharacterHeader :draft="profile.draft" @edit="editor?.openEditor(profile)" @history="historyOpen = true" @share="shareOpen = true"
            @archive="requestAction(false)" @remove="requestAction(true)" />
          <Tabs :model-value="cardPanes[selected] || 'attrs'" :items="panes" :label="t('fantasy.roster.sections', { name: profile.draft.name })"
            @update:model-value="cardPanes[selected] = $event">
            <template #default="{ active }">
              <div class="character-pane">
                <CharacterEquipmentBoard v-if="active.id === 'equipment'" :equipment="profile.draft.equipment"
                  @inspect="inspect(profile, $event, 'equipment')" @add="editor?.startAsset(profile, 'equipment', $event)" />
                <template v-else-if="active.id === 'pets'">
                  <Button size="sm" class="add-pet" :disabled="profile.draft.pets.length >= 30" aria-haspopup="dialog" @click="editor?.startAsset(profile, 'pets')">
                    <template #icon><PlusIcon class="zj-icon" /></template>{{ t('fantasy.assets.addPet') }}
                  </Button>
                  <p v-if="!profile.draft.pets.length">{{ t('fantasy.roster.noRecords', { section: active.label }) }}</p>
                  <ul v-else class="character-assets">
                    <li v-for="(pet, index) in profile.draft.pets" :key="index">
                      <CharacterPetCard :pet="pet" @inspect="inspect(profile, pet, 'pets')" />
                    </li>
                  </ul>
                </template>
                <CharacterMetrics v-else :pane="active.id" :school="profile.draft.school" :metrics="profile.draft.metrics" @edit="editor?.editMetric(profile, $event)" />
              </div>
            </template>
          </Tabs>
        </SurfacePanel>
        <ConfirmDialog v-model:open="confirmOpen" :busy="saving" :error="actionError" :cancel-label="t('common.cancel')"
          :title="t(removing ? 'fantasy.roster.removeTitle' : profile.draft.archived ? 'fantasy.roster.restoreTitle' : 'fantasy.roster.archiveTitle', { name: profileLabel(profile.draft, roles) })"
          :description="t(removing ? 'fantasy.roster.removeHint' : profile.draft.archived ? 'fantasy.roster.restoreHint' : 'fantasy.roster.archiveHint')"
          :confirm-label="t(removing ? 'common.confirmDelete' : profile.draft.archived ? 'fantasy.roster.restore' : 'fantasy.roster.archive')"
          @confirm="changeStatus" @closed="focusAfterAction" />
      </template>

      <Dialog v-if="economy" v-model:open="warehouseOpen" :title="t('fantasy.roster.warehouse')" :dismissible="!warehouseBusy" size="lg">
        <EconomyPage v-if="warehouseOpen" mode="warehouse" :title="t('fantasy.roster.warehouse')" :store="economy" embedded @busy="warehouseBusy = $event" />
      </Dialog>
      <Dialog v-model:open="assetOpen" :title="selectedAsset?.asset.name ?? t('fantasy.assets.item')">
        <template v-if="selectedAsset">
          <p v-if="assetSummary(selectedAsset.asset)">{{ assetSummary(selectedAsset.asset) }}</p>
          <p v-if="selectedAsset.asset.details" class="asset-detail">{{ selectedAsset.asset.details }}</p>
          <p v-else>{{ t('fantasy.assets.empty') }}</p>
        </template>
        <template #footer><Button @click="editSelectedAsset">{{ t('fantasy.assets.edit') }}</Button></template>
      </Dialog>
      <CharacterEditor ref="editor" :store="store" :engine="engine" :panes="panes" @saved="onSaved" />

      <CharacterShare v-if="profile" v-model:open="shareOpen" :draft="profile.draft" />
      <Dialog class="character-editor" v-model:open="historyOpen" :title="t('fantasy.roster.history')" :description="t('fantasy.growth.note')" size="lg">
        <CharacterHistory v-if="historyOpen" :initial="selected" :roles="roles" :store="store" />
      </Dialog>
    </template>
  </div>
</template>

<style scoped>
.character-page { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; container: character-page / inline-size; }
.character-panel { display: grid; gap: 12px; overflow-wrap: anywhere; padding: 16px; grid-template-columns: minmax(0, 1fr); }
@container character-page (max-width: 550px) {
  .character-page :deep(.heading-copy) { flex-basis: 8rem; }
  .character-panel :deep(.tab-list button) { padding-inline: 8px; }
}
.character-panel :is(h2, p) { margin: 0; }
.character-pane { margin-block-start: 12px; }
.character-editor :deep(.zj-dialog-frame) { block-size: min(740px, calc(100dvh - 34px)); }
.character-editor :deep(.zj-dialog-body) { flex: 1; }
.character-assets { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 305px), 1fr)); gap: 10px; margin: 0; padding: 0; list-style: none; }
.character-assets > li { min-inline-size: 0; }
.add-pet { margin-block-end: 10px; }
.asset-detail { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
