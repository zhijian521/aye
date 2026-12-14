<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef } from 'vue'

import type { CharacterProfile, CharacterStore } from '../../../contracts/characters'
import type { EconomyStore } from '../../../contracts/economy'
import { t } from '../../../localization'
import { Button, ConfirmDialog, createMessageQueue, Dialog, EmptyState, MessageHost, PageHeading, SurfacePanel, Tabs } from '../../../ui'
import { PlusIcon } from '../../../ui/icons'
import CharacterHeader from './CharacterHeader.vue'
import { lastCharacter, profileLabel, rememberCharacter } from './roster'
import CharacterEquipmentBoard from './CharacterEquipmentBoard.vue'
import CharacterEditor from './CharacterEditor.vue'
import CharacterHistory from './CharacterHistory.vue'
import CharacterShare from './CharacterShare.vue'
import CharacterPetCard from './CharacterPetCard.vue'
import type { OcrEngine } from '../../../contracts/ocr'
import CharacterMetrics from './CharacterMetrics.vue'

const props = defineProps<{ title: string; store?: CharacterStore; engine?: OcrEngine; listStock?: EconomyStore['listStock'] }>()
const profiles = shallowRef<CharacterProfile[]>([])
const roles = computed(() => profiles.value.map(p => p.draft))
const dialogCharacterId = ref('')
const shareProfile = computed(() => profiles.value.find(p => p.draft.id === dialogCharacterId.value))
const removalTarget = shallowRef<CharacterProfile>()
const messages = createMessageQueue()
const confirmOpen = ref(false)
const actionError = ref('')
const page = ref<HTMLElement>()
const cardPanes = ref<Record<string, string>>({})
const editor = ref<InstanceType<typeof CharacterEditor>>()
const loading = ref(false)
const loadError = ref('')
const saving = ref(false)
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
    dialogCharacterId.value = roles.value.find(role => role.id === previous)?.id ?? roles.value[0]?.id ?? ''
  } catch {
    loadError.value = t('fantasy.link.readError')
  } finally {
    loading.value = false
  }
  await nextTick()
  cardElement(dialogCharacterId.value)?.scrollIntoView({ block: 'start' })
}

function cardElement(id: string) {
  return Array.from(page.value?.querySelectorAll<HTMLElement>('.character-card') ?? [])
    .find(element => element.dataset.characterId === id)
}

function onSaved(saved: CharacterProfile) {
  const id = saved.draft.id
  const exists = profiles.value.some(p => p.draft.id === id)
  profiles.value = exists ? profiles.value.map(p => p.draft.id === id ? saved : p) : [saved, ...profiles.value]
  dialogCharacterId.value = id
  rememberCharacter(id)
  if (!exists) void nextTick(() => cardElement(id)?.scrollIntoView({ block: 'start' }))
  messages.success(t('fantasy.roster.saved'))
}

function setCardPane(id: string, pane: string) {
  cardPanes.value[id] = pane
  void nextTick(() => {
    cardElement(id)?.querySelector<HTMLElement>('.profile-tabs [role="tabpanel"]')?.scrollTo(0, 0)
  })
}

function openHistory(character: CharacterProfile) {
  dialogCharacterId.value = character.draft.id
  historyOpen.value = true
}

function openShare(character: CharacterProfile) {
  dialogCharacterId.value = character.draft.id
  shareOpen.value = true
}

function requestRemoval(character: CharacterProfile) {
  removalTarget.value = character
  actionError.value = ''
  confirmOpen.value = true
}

function closeRemoval() {
  removalTarget.value = undefined
  focusAfterAction()
}

async function removeCharacter() {
  const target = removalTarget.value
  if (!props.store || !target || saving.value) return
  const { draft, revision } = target
  saving.value = true
  actionError.value = ''
  try {
    await props.store.remove(draft.id, revision)
    profiles.value = profiles.value.filter(p => p.draft.id !== draft.id)
    delete cardPanes.value[draft.id]
    if (dialogCharacterId.value === draft.id) {
      dialogCharacterId.value = profiles.value[0]?.draft.id ?? ''
    }
    if (lastCharacter() === draft.id) rememberCharacter(dialogCharacterId.value)
    messages.success(t('fantasy.roster.removed'))
    confirmOpen.value = false
    removalTarget.value = undefined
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
    const target = page.value?.querySelector<HTMLElement>('.character-grid .character-head button') ?? page.value?.querySelector<HTMLElement>('.add-character')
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
        <Button class="add-character" :title="t('fantasy.roster.add')" variant="primary" :disabled="loading || !!loadError" aria-haspopup="dialog" @click="editor?.openEditor()"><template #icon><PlusIcon class="zj-icon" /></template>{{ t('fantasy.roster.character') }}</Button>
      </template>
    </PageHeading>
    <EmptyState v-if="!store" class="empty-page" :title="t('fantasy.roster.desktop')" />
    <template v-else>
      <p v-if="loadError" role="alert">{{ loadError }} <Button size="sm" @click="load">{{ t('common.retry') }}</Button></p>
      <p v-else-if="loading" role="status">{{ t('fantasy.link.loading') }}</p>
      <EmptyState v-else-if="!profiles.length" class="empty-page" role="status" :title="t('fantasy.roster.empty')" />
      <div v-else class="character-grid">
        <SurfacePanel v-for="character in profiles" :key="character.draft.id" as="section" variant="glass"
          class="character-card" :data-character-id="character.draft.id" @focusin="rememberCharacter(character.draft.id)"
          :aria-label="t('fantasy.roster.region', { name: profileLabel(character.draft, roles) })">
          <CharacterHeader :draft="character.draft" @edit="editor?.openEditor(character, cardPanes[character.draft.id])" @history="openHistory(character)"
            @share="openShare(character)" @remove="requestRemoval(character)" />
          <Tabs class="profile-tabs character-tabs" :model-value="cardPanes[character.draft.id] || 'attrs'" :items="panes"
            :label="t('fantasy.roster.sections', { name: profileLabel(character.draft, roles) })"
            @update:model-value="setCardPane(character.draft.id, $event)">
            <template #default="{ active }">
              <div class="character-pane">
                <CharacterEquipmentBoard v-if="active.id === 'equipment'" :equipment="character.draft.equipment"
                  @inspect="editor?.editItem(character, 'equipment', character.draft.equipment.indexOf($event))"
                  @add="editor?.startAsset(character, 'equipment', $event)" />
                <template v-else-if="active.id === 'pets'">
                  <Button size="sm" class="add-pet" :disabled="character.draft.pets.length >= 30" aria-haspopup="dialog" @click="editor?.startAsset(character, 'pets')">
                    <template #icon><PlusIcon class="zj-icon" /></template>{{ t('fantasy.assets.addPet') }}
                  </Button>
                  <p v-if="!character.draft.pets.length">{{ t('fantasy.roster.noRecords', { section: active.label }) }}</p>
                  <ul v-else class="character-assets">
                    <li v-for="(pet, index) in character.draft.pets" :key="index">
                      <CharacterPetCard :pet="pet" @inspect="editor?.editItem(character, 'pets', index)" />
                    </li>
                  </ul>
                </template>
                <CharacterMetrics v-else :pane="active.id" :school="character.draft.school" :metrics="character.draft.metrics" @edit="editor?.editMetric(character, $event)" />
              </div>
            </template>
          </Tabs>
        </SurfacePanel>
      </div>
      <ConfirmDialog v-if="removalTarget" v-model:open="confirmOpen" :busy="saving" :error="actionError" :cancel-label="t('common.cancel')"
        :title="t('fantasy.roster.removeTitle', { name: profileLabel(removalTarget.draft, roles) })"
        :description="t('fantasy.roster.removeHint')" :confirm-label="t('common.confirmDelete')"
        @confirm="removeCharacter" @closed="closeRemoval" />

      <CharacterEditor ref="editor" :store="store" :engine="engine" :panes="panes" :list-stock="listStock" @saved="onSaved" />

      <CharacterShare v-if="shareProfile" v-model:open="shareOpen" :draft="shareProfile.draft" />
      <Dialog class="character-editor" v-model:open="historyOpen" :title="t('fantasy.roster.history')" :description="t('fantasy.growth.note')" size="lg">
        <CharacterHistory v-if="historyOpen" :initial="dialogCharacterId" :roles="roles" :store="store" />
      </Dialog>
    </template>
  </div>
</template>

<style scoped>
.character-page { flex: 1; min-block-size: 0; display: flex; flex-direction: column; gap: 14px; container: character-page / inline-size; }
.empty-page { align-self: center; margin-block: auto; }
.character-grid { --character-card-width: 376px; flex: 1; min-block-size: 0; display: grid; grid-template-columns: repeat(auto-fill, min(100%, var(--character-card-width))); align-content: start; gap: 14px; overflow: auto; overscroll-behavior: contain; padding: 2px 4px 8px; }
.character-card { --zj-panel-padding: 0px; --zj-panel-radius: var(--zj-radius); min-inline-size: 0; block-size: 640px; display: grid; grid-template-rows: auto minmax(0, 1fr); overflow: hidden; }
.profile-tabs { --profile-inset: 12px; min-block-size: 0; display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); overflow: hidden; }
.profile-tabs :deep(.tab-list) { margin-inline: var(--profile-inset); }
.profile-tabs :deep([role="tabpanel"]) { min-block-size: 0; overflow: auto; overscroll-behavior: contain; padding: 12px var(--profile-inset) 16px; }
.character-pane { min-block-size: 100%; }
@container character-page (max-width: 550px) {
  .character-page :deep(.heading-copy) { flex-basis: 8rem; }
  .character-card :deep(.tab-list button) { padding-inline: 3px; font-size: 12px; }
}
.character-page :deep(.character-tabs .tab-list) {
  isolation: isolate;
  min-width: 0;
  flex-wrap: nowrap;
  overflow-x: auto;
  padding: 3px;
  gap: 2px;
  border: 0;
  border-radius: var(--zj-radius);
  background: var(--zj-control-track);
  box-shadow: var(--zj-inset-shadow);
}
.character-page :deep(.character-tabs .tab-list button) { isolation: isolate; flex: 1 0 auto; padding: 5px 6px; font-size: 12px; border-radius: var(--zj-control-radius-inner); }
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
}
.character-editor > :deep(.zj-dialog-frame) { block-size: min(740px, calc(100dvh - 34px)); }
.character-editor > :deep(.zj-dialog-frame > .zj-dialog-body) { flex: 1; }
.character-assets { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 305px), 1fr)); gap: 10px; margin: 0; padding: 0; list-style: none; }
.character-assets > li { min-inline-size: 0; }
.add-pet { margin-block-end: 10px; }
@media (prefers-reduced-motion: reduce) {
  .character-pane :deep(:is(button.reading, .pet-slip, .pet-board, .gear-slot)) { transition: none; }
}
</style>

<style>
/* WebView2 的标准 thin 会覆盖自定义滑块，并在 Windows 显示上下箭头。 */
.character-page :is(.character-grid, .profile-tabs > [role="tabpanel"], .character-editor :is(.zj-dialog-body, .capture-column, .draft-card, .asset-scroll, .tiles, textarea)) {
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
