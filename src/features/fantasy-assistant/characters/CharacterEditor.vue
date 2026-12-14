<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useId } from 'vue'

import type { CharacterProfile, CharacterStore } from '../../../contracts/characters'
import type { OcrEngine } from '../../../contracts/ocr'
import { t } from '../../../localization'
import { Button, Dialog, Tabs, TextField } from '../../../ui'
import { PlusIcon } from '../../../ui/icons'
import CharacterAssetEditor from './CharacterAssetEditor.vue'
import CharacterMetricReview from './CharacterMetricReview.vue'
import CharacterMetrics from './CharacterMetrics.vue'
import { editAsset, type AssetGroup } from './assets'
import { createForm, validateForm } from './character-form'
import type { Change } from './metric-review'
import { metricPanes, setMetric, type MetricKey } from './metrics'
import { schoolNames } from './schools'

const props = defineProps<{ store: CharacterStore; engine?: OcrEngine; panes: { id: string; label: string }[] }>()
const emit = defineEmits<{ saved: [profile: CharacterProfile] }>()
const original = shallowRef<CharacterProfile>()
const editing = ref(false)
const editorPane = ref('attrs')
const form = ref(createForm())
const editorForm = ref<HTMLFormElement>()
const editorId = useId()
const saving = ref(false)
const saveError = ref('')
const metricBoard = ref<InstanceType<typeof CharacterMetrics>>()
const assetGroup = computed<AssetGroup>(() => editorPane.value === 'pets' ? 'pets' : 'equipment')
const hasMetrics = computed(() => Object.values(metricPanes).some(p => p === editorPane.value))

function openEditor(profile?: CharacterProfile, pane = 'attrs') {
  editorPane.value = pane
  original.value = profile
  form.value = createForm(profile?.draft)
  saveError.value = ''
  editing.value = true
}

function editItem(profile: CharacterProfile, pane: AssetGroup, index: number) {
  openEditor(profile, pane)
  void focusEditRow(`asset-${index}`)
}

async function addAsset(group: AssetGroup, slot = '') {
  const rows = form.value[group]
  if (rows.length >= 30) {
    saveError.value = t('fantasy.assets.limit')
    return
  }
  rows.push({ ...editAsset(), slot })
  await focusEditRow(`asset-${rows.length - 1}`)
}

function startAsset(profile: CharacterProfile, group: AssetGroup, slot = '') {
  openEditor(profile, group)
  void addAsset(group, slot)
}

async function editMetric(profile: CharacterProfile, row: MetricKey) {
  openEditor(profile, metricPanes[row.group])
  await nextTick()
  metricBoard.value?.focusField(row)
}

async function focusEditRow(key: string) {
  await nextTick()
  editorForm.value?.querySelector<HTMLElement>(`[data-edit-row="${key}"] input`)?.focus()
}

function applyChanges(changes: Change[]) {
  for (const change of changes) {
    if (change.field) setMetric(form.value.metrics, change.field, change.after)
    else if (change.key === 'name') form.value.name = String(change.after)
    else if (change.key === 'level') form.value.level = Number(change.after)
  }
  saveError.value = ''
}

async function save() {
  if (saving.value) return
  const result = validateForm(form.value, original.value?.draft)
  if ('error' in result) {
    saveError.value = result.error
    if (result.pane) editorPane.value = result.pane
    await nextTick()
    if (result.metric) metricBoard.value?.focusField(result.metric)
    if (result.field) editorForm.value?.querySelector<HTMLInputElement>(`input[name="${result.field}"]`)?.focus()
    if (result.assetIndex !== undefined) await focusEditRow(`asset-${result.assetIndex}`)
    return
  }
  saveError.value = ''
  saving.value = true
  try {
    const saved = await props.store.save(result.draft, original.value?.revision ?? 0)
    editing.value = false
    emit('saved', saved)
  } catch (error) {
    saveError.value = t(error === 'revision-conflict' ? 'fantasy.roster.saveConflict'
      : error === 'invalid-input' ? 'fantasy.roster.invalidDraft'
        : error === 'limit-reached' ? 'fantasy.roster.profileLimit' : 'fantasy.roster.saveUnknown')
  } finally {
    saving.value = false
  }
}

defineExpose({ openEditor, startAsset, editItem, editMetric })
</script>

<template>
  <Dialog class="character-editor" v-model:open="editing" :title="t(original ? 'fantasy.roster.editTitle' : 'fantasy.roster.add')" size="lg" :dismissible="!saving">
    <form :id="editorId" ref="editorForm" class="character-form" novalidate @submit.prevent="save">
      <Tabs v-model="editorPane" :items="panes" :label="t('fantasy.roster.editorSections')" :focus-panel="false">
        <div class="character-form character-pane">
          <div v-if="editorPane === 'attrs'" class="character-fields character-basics">
            <TextField v-model="form.name" name="name" :label="t('fantasy.roster.name')" maxlength="60" required autofocus :disabled="saving" />
            <TextField v-model="form.server" :label="t('fantasy.roster.server')" maxlength="60" :disabled="saving" />
            <TextField v-model="form.gameId" name="gameId" :label="t('fantasy.roster.gameId')" :placeholder="t('fantasy.roster.idHint')" inputmode="numeric" :disabled="saving" />
            <TextField v-model="form.school" :label="t('fantasy.roster.school')" list="mh-schools" maxlength="60" :disabled="saving" />
            <datalist id="mh-schools"><option v-for="name in schoolNames" :key="name" :value="name" /></datalist>
            <TextField v-model="form.guild" :label="t('fantasy.roster.guild')" maxlength="60" :disabled="saving" />
            <label class="zj-field">
              <span class="zj-field-label">{{ t('fantasy.roster.level') }}</span>
              <input v-model.number="form.level" name="level" class="zj-field-control" type="number" min="1" max="200" step="1" :disabled="saving" />
            </label>
          </div>
          <CharacterMetricReview v-if="editing && hasMetrics" :draft="form" :engine="engine" :disabled="saving" @apply="applyChanges" />
          <CharacterMetrics v-if="hasMetrics" ref="metricBoard" editing :pane="editorPane" :school="form.school" :metrics="form.metrics" :disabled="saving" />
          <template v-else>
            <CharacterAssetEditor v-for="(row, index) in form[assetGroup]" :key="`${assetGroup}-${index}`"
              :row="row" :group="assetGroup" :n="index + 1" :data-edit-row="`asset-${index}`" :disabled="saving"
              @remove="form[assetGroup].splice(index, 1)" />
            <Button class="add-asset" :disabled="saving || form[assetGroup].length >= 30" @click="addAsset(assetGroup)">
              <template #icon><PlusIcon class="zj-icon" /></template>{{ t(assetGroup === 'pets' ? 'fantasy.assets.addPet' : 'fantasy.assets.addGear') }}
            </Button>
          </template>
        </div>
      </Tabs>
    </form>
    <template #footer>
      <div class="character-actions editor-actions">
        <span v-if="saveError" role="alert">{{ saveError }}</span>
        <Button :disabled="saving" @click="editing = false">{{ t('common.cancel') }}</Button>
        <Button variant="primary" type="submit" :form="editorId" :loading="saving">{{ t('fantasy.roster.save') }}</Button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.editor-actions { justify-content: end; }
.editor-actions [role="alert"] { flex: 1 1 200px; font-size: 13px; color: var(--zj-status-danger-ink); }
.character-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.character-form { display: grid; gap: 12px; overflow-wrap: anywhere; container: character-form / inline-size; }
.character-basics { grid-template-columns: repeat(3, minmax(0, 1fr)); }
@container character-form (max-width: 530px) { .character-basics { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@container character-form (max-width: 330px) { .character-basics { grid-template-columns: minmax(0, 1fr); } }
.character-pane { margin-block-start: 12px; }
.character-editor :deep(.zj-dialog-frame) { block-size: min(740px, calc(100dvh - 34px)); }
.character-editor :deep(.zj-dialog-body) { flex: 1; }
.character-fields { display: grid; gap: 8px; align-items: end; }
.add-asset { justify-self: start; }
</style>
