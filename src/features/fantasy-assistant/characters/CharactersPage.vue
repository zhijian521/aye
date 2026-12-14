<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'

import type { CharacterAsset, CharacterProfile, CharacterStore } from '../../../contracts/characters'
import { t } from '../../../localization'
import { Button, ConfirmDialog, createMessageQueue, Dialog, EmptyState, MessageHost, PageHeading, SurfacePanel, Tabs } from '../../../ui'
import { PlusIcon } from '../../../ui/icons'
import CharacterHeader from './CharacterHeader.vue'
import CharacterRoster from './CharacterRoster.vue'
import { lastCharacter, profileLabel, rememberCharacter } from './roster'
import CharacterGearDetails from './CharacterGearDetails.vue'
import { petDetails } from './asset-readouts'
import CharacterEquipmentBoard from './CharacterEquipmentBoard.vue'
import CharacterEditor from './CharacterEditor.vue'
import CharacterHistory from './CharacterHistory.vue'
import CharacterShare from './CharacterShare.vue'
import { assetSummary, type AssetGroup } from './assets'
import CharacterPetCard from './CharacterPetCard.vue'
import type { OcrEngine } from '../../../contracts/ocr'
import CharacterMetrics from './CharacterMetrics.vue'

const props = defineProps<{ title: string; store?: CharacterStore; engine?: OcrEngine }>()
const profiles = shallowRef<CharacterProfile[]>([])
const roles = computed(() => profiles.value.map(p => p.draft))
const selected = ref('')
const profile = computed(() => profiles.value.find(p => p.draft.id === selected.value))
const messages = createMessageQueue()
const confirmOpen = ref(false)
const actionError = ref('')
const page = ref<HTMLElement>()
watch(selected, rememberCharacter)
const cardPanes = ref<Record<string, string>>({})
const activePane = computed(() => cardPanes.value[selected.value] || 'attrs')
watch([selected, activePane], () => {
  page.value?.querySelector('.profile-tabs [role="tabpanel"]')?.scrollTo(0, 0)
}, { flush: 'post' })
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
    selected.value = roles.value.find(role => role.id === previous)?.id ?? roles.value[0]?.id ?? ''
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

function requestRemoval() {
  actionError.value = ''
  confirmOpen.value = true
}

async function removeCharacter() {
  if (!props.store || !profile.value || saving.value) return
  const { draft, revision } = profile.value
  saving.value = true
  actionError.value = ''
  try {
    await props.store.remove(draft.id, revision)
    const index = profiles.value.findIndex(p => p.draft.id === draft.id)
    profiles.value = profiles.value.filter(p => p.draft.id !== draft.id)
    delete cardPanes.value[draft.id]
    selected.value = roles.value[index]?.id ?? roles.value.at(-1)?.id ?? ''
    messages.success(t('fantasy.roster.removed'))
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
  <div ref="page" class="character-page" :class="{ 'has-profile': profile }">
    <MessageHost :queue="messages" />
    <PageHeading :title="title">
      <template v-if="store" #actions>
        <Button class="add-character" :title="t('fantasy.roster.add')" variant="primary" :disabled="loading || !!loadError" aria-haspopup="dialog" @click="editor?.openEditor()"><template #icon><PlusIcon class="zj-icon" /></template>{{ t('fantasy.roster.character') }}</Button>
      </template>
    </PageHeading>
    <EmptyState v-if="!store" class="empty-page" :title="t('fantasy.roster.desktop')" />
    <template v-else>
      <p v-if="loadError" role="alert">{{ loadError }} <Button size="sm" @click="load">{{ t('common.retry') }}</Button></p>
      <p v-else-if="loading" role="status">{{ t('fantasy.link.loading') }}</p>
      <EmptyState v-else-if="!profile" class="empty-page" role="status" :title="t('fantasy.roster.empty')" />
      <template v-else>
        <CharacterRoster v-model="selected" :roles="roles" />
        <SurfacePanel as="section" variant="raised" class="character-panel" :aria-label="t('fantasy.roster.region', { name: profile.draft.name })">
          <CharacterHeader :draft="profile.draft" @edit="editor?.openEditor(profile)" @history="historyOpen = true" @share="shareOpen = true"
            @remove="requestRemoval" />
          <Tabs class="profile-tabs character-tabs" :model-value="activePane" :items="panes" :label="t('fantasy.roster.sections', { name: profile.draft.name })"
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
          :title="t('fantasy.roster.removeTitle', { name: profileLabel(profile.draft, roles) })"
          :description="t('fantasy.roster.removeHint')" :confirm-label="t('common.confirmDelete')"
          @confirm="removeCharacter" @closed="focusAfterAction" />
      </template>

      <Dialog v-model:open="assetOpen" :title="selectedAsset?.asset.name ?? t('fantasy.assets.item')">
        <CharacterGearDetails v-if="selectedAsset?.pane === 'equipment'" :asset="selectedAsset.asset" />
        <template v-else-if="selectedAsset">
          <p v-if="assetSummary(selectedAsset.asset)">{{ assetSummary(selectedAsset.asset) }}</p>
          <p v-if="selectedAsset.asset.details" class="asset-detail">{{ petDetails(selectedAsset.asset.details) }}</p>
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
.character-page { flex: 1; min-block-size: 0; display: grid; grid-template-rows: auto minmax(0, 1fr); grid-template-columns: minmax(0, 1fr); gap: 14px; container: character-page / inline-size; }
.empty-page { place-self: center; }
.character-page.has-profile { grid-template-rows: auto auto minmax(0, 1fr); }
.has-profile .character-panel { grid-template-rows: auto minmax(0, 1fr); }
.profile-tabs { display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(96px, 1fr); }
.profile-tabs :deep([role="tabpanel"]) { overflow: auto; overscroll-behavior: contain; margin-inline: -4px; padding: 12px 4px 4px; }
.character-panel { display: grid; gap: 12px; overflow-wrap: anywhere; padding: 16px; grid-template-columns: minmax(0, 1fr); }
@container character-page (max-width: 550px) {
  .character-page :deep(.heading-copy) { flex-basis: 8rem; }
  .character-panel :deep(.tab-list button) { padding-inline: 8px; }
}
.character-page :deep(.character-tabs .tab-list) {
  isolation: isolate;
  width: fit-content;
  padding: 3px;
  gap: 2px;
  border: 0;
  border-radius: var(--zj-radius);
  background: var(--zj-control-track);
  box-shadow: var(--zj-inset-shadow);
}
.character-page :deep(.character-tabs .tab-list button) { isolation: isolate; flex: 1; padding-block: 5px; font-size: 13px; border-radius: var(--zj-control-radius-inner); }
.character-page :deep(.character-tabs .tab-slider) { z-index: -1; }
.character-page :deep(.character-tabs .tab-list button:focus-visible) { outline-offset: -2px; }
.character-page :deep(.character-tabs .tab-list:not(.has-indicator) button::after) { z-index: -1; }
.character-page :deep(.character-tabs .tab-slider::after),
.character-page :deep(.character-tabs .tab-list:not(.has-indicator) button[aria-selected='true']::after) {
  inset: 0;
  height: auto;
  background: var(--zj-control-selected, var(--zj-button-secondary-surface));
  border-radius: var(--zj-control-radius-inner);
  box-shadow: var(--zj-control-selected-shadow, var(--zj-button-secondary-shadow));
}
.character-panel :is(h2, p) { margin: 0; }
.character-pane :deep(:is(button.reading, .pet-slip, .pet-board, .gear-slot)) {
  background: var(--zj-panel-quiet-background);
  box-shadow: var(--zj-rule);
  transition: background-color var(--zj-motion-fast), box-shadow var(--zj-motion-fast);
}
.character-pane :deep(:is(.value, .pet-value)) {
  min-inline-size: 3.6em;
  padding: 1px 6px;
  border-radius: var(--zj-radius);
  text-align: center;
  background: var(--zj-button-secondary-surface);
  box-shadow: var(--zj-button-secondary-shadow);
}
.character-pane :deep(:is(button.reading, .gear-slot, .pet-board):is(:hover, :focus-visible)) {
  background: var(--zj-menu-hover);
  box-shadow: var(--zj-button-secondary-shadow);
}
.character-pane :deep(:is(button.reading, .gear-slot, .pet-board):active) { box-shadow: var(--zj-inset-shadow); }
.character-pane :deep(button.reading:focus-visible) { outline: 2px solid var(--zj-focus); }
.character-pane :deep(.character-value) {
  color: var(--zj-focus);
  font-size: calc(1em + 2px);
  font-weight: 500;
  /* Nunito 仅注册了 400，按读数局部指定可变字重。 */
  font-variation-settings: 'wght' 500;
}
.character-editor :deep(.zj-dialog-frame) { block-size: min(740px, calc(100dvh - 34px)); }
.character-editor :deep(.zj-dialog-body) { flex: 1; }
.character-assets { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 305px), 1fr)); gap: 10px; margin: 0; padding: 0; list-style: none; }
.character-assets > li { min-inline-size: 0; }
.add-pet { margin-block-end: 10px; }
.asset-detail { white-space: pre-wrap; overflow-wrap: anywhere; }
@media (prefers-reduced-motion: reduce) {
  .character-pane :deep(:is(button.reading, .pet-slip, .pet-board, .gear-slot)) { transition: none; }
}
</style>

<style>
/* WebView2 的标准 thin 会覆盖自定义滑块，并在 Windows 显示上下箭头。 */
.character-page :is(.profile-tabs > [role="tabpanel"], .character-editor :is(.zj-dialog-body, .capture-column, .draft-card, .tiles, textarea)) {
  &::-webkit-scrollbar { width: 5px; height: 5px; }
  &::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
  &::-webkit-scrollbar-track, &::-webkit-scrollbar-corner { background: transparent; }
  &::-webkit-scrollbar-thumb { background: var(--zj-focus); border-radius: 99px; }
  @supports not selector(::-webkit-scrollbar) {
    scrollbar-width: thin;
    scrollbar-color: var(--zj-focus) transparent;
  }
}
</style>
