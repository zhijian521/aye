<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useId, watch } from 'vue'

import type { CharacterProfile, CharacterStore } from '../../../contracts/characters'
import type { EconomyStore } from '../../../contracts/economy'
import type { OcrEngine } from '../../../contracts/ocr'
import { t } from '../../../localization'
import {
    Button,
    ConfirmDialog,
    Dialog,
    IconButton,
    SelectField,
    SurfacePanel,
    Tabs,
    TextField,
    vTooltip,
} from '../../../ui'
import { CheckIcon, MinusIcon, PlusIcon } from '../../../ui/icons'
import CharacterAssetPicker from './CharacterAssetPicker.vue'
import CharacterAssetEditor from './CharacterAssetEditor.vue'
import CharacterExperience from './CharacterExperience.vue'
import CharacterHeader from './CharacterHeader.vue'
import CharacterImport from './CharacterImport.vue'
import CharacterMetrics from './CharacterMetrics.vue'
import { editAsset, isBlankAsset, sameAsset, type AssetGroup, type EditableAsset } from './assets'
import { slotLabels } from './game-icons'
import { createForm, validateForm } from './character-form'
import type { AssetImport } from './ocr/asset-panels'
import type { MetricImport } from './ocr/metric-import'
import { experienceFields, metricKey, metricLimit, metricPanes, setMetric, type MetricKey } from './metrics'
import { schoolNames } from './schools'

const props = defineProps<{
    store: CharacterStore
    engine?: OcrEngine
    listStock?: EconomyStore['listStock']
    panes: { id: string; label: string }[]
}>()
const emit = defineEmits<{ saved: [profile: CharacterProfile] }>()
const original = shallowRef<CharacterProfile>()
const editing = ref(false)
const quick = shallowRef<MetricKey>()
const selectedIndex = ref({ equipment: 0, pets: 0 })
const editorPane = ref('attrs')
const form = ref(createForm())
const imported = ref(new Map<string, { before: number; after: number }>())
const updates = computed(() => {
    const hints = new Map<string, string>()
    const values = new Map(form.value.metrics.map((row) => [metricKey(row), row.value]))
    for (const [key, { before, after }] of imported.value) {
        const value = key === 'level' ? form.value.level : values.get(key)
        if (value === after) hints.set(key, t('fantasy.metrics.updated', { before, after }))
    }
    return hints
})
const editorForm = ref<HTMLFormElement>()
const editorId = useId()
const saving = ref(false)
const saveError = ref('')
const importer = ref<InstanceType<typeof CharacterImport>>()
const metricBoard = ref<InstanceType<typeof CharacterMetrics>>()
const assetGroup = computed<AssetGroup>(() => (editorPane.value === 'pets' ? 'pets' : 'equipment'))
const hasMetrics = computed(() => Object.values(metricPanes).some((p) => p === editorPane.value))
const schoolOptions = computed(() => {
    const options = schoolNames.map((name) => ({ value: name, label: name }))
    if (form.value.school && !schoolNames.includes(form.value.school)) {
        options.unshift({ value: form.value.school, label: form.value.school })
    }
    return [{ value: '', label: t('common.none') }, ...options]
})

const title = computed(() => {
    if (quick.value) return t('fantasy.metrics.quick', { name: quick.value.name })
    return original.value ? t('fantasy.roster.editTitle', { name: original.value.draft.name }) : t('fantasy.roster.add')
})
const index = computed(() => selectedIndex.value[assetGroup.value])
const activeAsset = computed(() => form.value[assetGroup.value][index.value])
const occupied = computed(() => form.value.equipment.map((row) => row.slot))
const replacement = shallowRef<{ rows: EditableAsset[]; focus: number; slots: string }>()
const quickExperience = computed(() => quick.value && metricKey(quick.value) === metricKey(experienceFields[0]))
const quickValue = computed({
    get: () =>
        String(form.value.metrics.find((row) => quick.value && metricKey(row) === metricKey(quick.value))?.value ?? ''),
    set: (value) => {
        if (quick.value) setMetric(form.value.metrics, quick.value, value)
    },
})
watch(
    [editorPane, index],
    () => editorForm.value?.querySelector('.asset-scroll, .draft-card:not(.asset-panel)')?.scrollTo(0, 0),
    { flush: 'post' },
)

function openEditor(profile?: CharacterProfile, pane = 'attrs') {
    replacement.value = undefined
    selectedIndex.value = { equipment: 0, pets: 0 }
    quick.value = undefined
    editorPane.value = pane
    original.value = profile
    imported.value.clear()
    form.value = createForm(profile?.draft)
    saveError.value = ''
    editing.value = true
}

function editItem(profile: CharacterProfile, pane: AssetGroup, index: number) {
    openEditor(profile, pane)
    void selectAsset(index)
}

async function addAsset(group: AssetGroup, slot = '') {
    const rows = form.value[group]
    // Switching between vacant slots should not leave a stack of required blank items.
    const empty = rows.findIndex(isBlankAsset)
    if (empty >= 0) {
        if (slot) rows[empty].slot = slot
        await selectAsset(empty)
        return
    }
    if (group === 'pets' && rows.length >= 30) {
        saveError.value = t('fantasy.assets.limit')
        return
    }
    rows.push({ ...editAsset(), slot })
    await selectAsset(rows.length - 1)
}

function startAsset(profile: CharacterProfile, group: AssetGroup, slot = '') {
    openEditor(profile, group)
    void addAsset(group, slot)
}

function editMetric(profile: CharacterProfile, row: MetricKey) {
    openEditor(profile, metricPanes[row.group])
    quick.value = row
}

async function fullEditor() {
    const row = quick.value
    quick.value = undefined
    await nextTick()
    if (row) metricBoard.value?.focusField(row)
}

async function selectAsset(i: number) {
    selectedIndex.value[assetGroup.value] = i
    await nextTick()
    editorForm.value
        ?.querySelector('.tiles [aria-pressed="true"]')
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    editorForm.value?.querySelector<HTMLInputElement>('.asset-name')?.focus()
}

function removeAsset() {
    const rows = form.value[assetGroup.value]
    rows.splice(index.value, 1)
    selectedIndex.value[assetGroup.value] = Math.max(0, Math.min(index.value, rows.length - 1))
    void nextTick(() => {
        const picker = editorForm.value?.querySelector('.asset-picker')
        const target =
            picker?.querySelector<HTMLElement>('[aria-pressed="true"]') ??
            picker?.querySelector<HTMLElement>('.tiles button')
        target?.focus()
    })
}

function applyAssets(group: AssetGroup, rows: EditableAsset[], focus: number) {
    replacement.value = undefined
    form.value[group] = rows
    editorPane.value = group
    saveError.value = ''
    void selectAsset(focus)
}

function importAsset({ group, asset, paired }: AssetImport) {
    // 在副本中按格子分配位置。双栏玉魄一起确认，取消不会留下半组数据。
    const rows = [...form.value[group]]
    const currentSlot = group === 'equipment' && editorPane.value === group ? activeAsset.value?.slot : undefined
    const conflicts: string[] = []
    let focus = -1
    for (const item of paired ? [asset, paired] : [asset]) {
        const imported = editAsset(item, group)
        if (group === 'equipment' && !slotLabels[imported.slot]) {
            saveError.value = t('fantasy.assets.chooseSlot')
            return
        }
        let target = rows.findIndex((row) =>
            group === 'equipment' ? row.slot === imported.slot : sameAsset(row, imported),
        )
        if (target < 0) target = rows.findIndex((row) => isBlankAsset(row) && row.slot !== paired?.slot)
        if (target < 0) target = rows.length
        if (group === 'pets' && target >= 30) {
            saveError.value = t('fantasy.assets.limit')
            return
        }
        const previous = rows[target]
        if (!previous || !sameAsset(previous, imported)) {
            if (previous && !isBlankAsset(previous)) conflicts.push(slotLabels[imported.slot])
            rows[target] = imported
        }
        if (focus < 0 || imported.slot === currentSlot) focus = target
    }
    if (conflicts.length) replacement.value = { rows, focus, slots: conflicts.join('、') }
    else applyAssets(group, rows, focus)
}

function applyChanges({ basics, metrics, pane }: MetricImport) {
    // 同一轮编辑中连续识别，始终与首次覆盖前的读数对比。只提示有旧值的项目。
    function mark(key: string, previous: number | string | null | undefined, after: number) {
        if (previous == null || previous === '' || !/^\d+$/.test(String(previous))) return
        const before = imported.value.get(key)?.before ?? Number(previous)
        if (before === after) imported.value.delete(key)
        else imported.value.set(key, { before, after })
    }
    if (basics.level != null) mark('level', form.value.level, basics.level)
    const values = new Map(form.value.metrics.map((field) => [metricKey(field), field.value]))
    for (const field of metrics) mark(metricKey(field), values.get(metricKey(field)), field.value)
    Object.assign(form.value, basics)
    for (const field of metrics) setMetric(form.value.metrics, field, field.value)
    editorPane.value = pane
    saveError.value = ''
}

async function save() {
    if (saving.value || importer.value?.busy) return
    const result = validateForm(form.value, original.value?.draft)
    if ('error' in result) {
        saveError.value = result.error
        const invalid = result.metric && metricKey(result.metric)
        if (
            quick.value &&
            invalid &&
            (metricKey(quick.value) === invalid ||
                (quickExperience.value && invalid === metricKey(experienceFields[1])))
        ) {
            const inputs = editorForm.value?.querySelectorAll('input')
            inputs?.[quickExperience.value && invalid === metricKey(experienceFields[1]) ? 1 : 0]?.focus()
            return
        }
        quick.value = undefined
        if (result.pane) editorPane.value = result.pane
        await nextTick()
        if (result.metric) metricBoard.value?.focusField(result.metric)
        if (result.field) editorForm.value?.querySelector<HTMLInputElement>(`input[name="${result.field}"]`)?.focus()
        if (result.assetIndex !== undefined) await selectAsset(result.assetIndex)
        return
    }
    saveError.value = ''
    saving.value = true
    try {
        const saved = await props.store.save(result.draft, original.value?.revision ?? 0)
        editing.value = false
        emit('saved', saved)
    } catch (error) {
        saveError.value = t(
            error === 'revision-conflict'
                ? 'fantasy.roster.saveConflict'
                : error === 'invalid-input'
                  ? 'fantasy.roster.invalidDraft'
                  : error === 'limit-reached'
                    ? 'fantasy.roster.profileLimit'
                    : 'fantasy.roster.saveUnknown',
        )
    } finally {
        saving.value = false
    }
}

defineExpose({ openEditor, startAsset, editItem, editMetric })
</script>

<template>
    <Dialog
        v-model:open="editing"
        :class="quick ? 'quick-editor' : 'character-editor'"
        :size="quick ? 'sm' : 'lg'"
        :dismissible="!saving"
        :title="title"
    >
        <form v-if="editing" :id="editorId" ref="editorForm" novalidate @submit.prevent="save">
            <CharacterExperience v-if="quickExperience" :metrics="form.metrics" :disabled="saving" editing autofocus />
            <div v-else-if="quick" class="quick-field">
                <IconButton
                    variant="secondary"
                    size="sm"
                    :icon="MinusIcon"
                    :label="t('fantasy.metrics.minus')"
                    :disabled="saving || !(Number(quickValue) > 0)"
                    @click="quickValue = String(Number(quickValue) - 1)"
                />
                <TextField
                    v-model="quickValue"
                    autofocus
                    inputmode="numeric"
                    :label="quick.name"
                    presentation="large"
                    :disabled="saving"
                />
                <IconButton
                    variant="secondary"
                    size="sm"
                    :icon="PlusIcon"
                    :label="t('fantasy.metrics.plus')"
                    :disabled="saving || !(Number(quickValue) < metricLimit(quick))"
                    @click="quickValue = String(Number(quickValue) + 1)"
                />
            </div>
            <div v-else class="character-form">
                <label v-if="editorPane === 'attrs'" class="game-id"
                    >{{ t('fantasy.roster.gameId') }}
                    <input
                        v-model="form.gameId"
                        name="gameId"
                        class="zj-field-control"
                        :placeholder="t('fantasy.roster.idHint')"
                        inputmode="numeric"
                        :disabled="saving"
                    />
                </label>
                <Tabs
                    v-model="editorPane"
                    class="editor-tabs"
                    variant="compact"
                    :items="panes"
                    :label="t('fantasy.roster.editorSections')"
                    :focus-panel="false"
                >
                    <div class="capture-column">
                        <CharacterAssetPicker
                            v-if="!hasMetrics"
                            :group="assetGroup"
                            :rows="form[assetGroup]"
                            :selected="index"
                            :disabled="saving"
                            :list-stock="listStock"
                            @import="importAsset"
                            @select="selectAsset"
                            @add="addAsset(assetGroup, $event)"
                        />
                        <CharacterImport
                            ref="importer"
                            :pets="editorPane === 'pets'"
                            :draft="form"
                            :engine="engine"
                            :disabled="saving"
                            @apply="applyChanges"
                            @asset="importAsset"
                        />
                    </div>
                    <SurfacePanel variant="glass" class="draft-card" :class="{ 'asset-panel': !hasMetrics }">
                        <div v-if="editorPane === 'attrs'" class="character-basics">
                            <TextField
                                v-model="form.name"
                                name="name"
                                :label="t('fantasy.roster.name')"
                                :placeholder="t('fantasy.roster.name')"
                                maxlength="60"
                                required
                                autofocus
                                :disabled="saving"
                            />
                            <input
                                v-model.number="form.level"
                                name="level"
                                v-tooltip="updates.get('level')"
                                :aria-description="updates.get('level')"
                                :class="{ 'is-updated': updates.has('level') }"
                                class="zj-field-control"
                                type="number"
                                min="1"
                                max="200"
                                step="1"
                                :aria-label="t('fantasy.roster.level')"
                                :placeholder="t('fantasy.roster.shortLevel')"
                                :disabled="saving"
                            />
                            <SelectField
                                v-model="form.school"
                                :label="t('fantasy.roster.school')"
                                :options="schoolOptions"
                                :disabled="saving"
                            />
                            <TextField
                                v-model="form.server"
                                :label="t('fantasy.roster.server')"
                                :placeholder="t('fantasy.roster.server')"
                                maxlength="60"
                                :disabled="saving"
                            />
                            <TextField
                                v-model="form.guild"
                                :label="t('fantasy.roster.guild')"
                                :placeholder="t('fantasy.roster.guild')"
                                maxlength="60"
                                :disabled="saving"
                            />
                        </div>
                        <CharacterHeader v-else-if="hasMetrics" :draft="form" preview />
                        <CharacterMetrics
                            v-if="hasMetrics"
                            ref="metricBoard"
                            editing
                            :updates="updates"
                            :pane="editorPane"
                            :school="form.school"
                            :metrics="form.metrics"
                            :disabled="saving"
                        />
                        <CharacterAssetEditor
                            v-else-if="activeAsset"
                            :key="assetGroup"
                            :row="activeAsset"
                            :group="assetGroup"
                            :occupied="occupied"
                            :n="index + 1"
                            :disabled="saving"
                            @remove="removeAsset"
                        />
                        <p v-else class="no-asset">
                            {{
                                t('fantasy.roster.noRecords', {
                                    section: t(
                                        assetGroup === 'pets' ? 'fantasy.roster.pets' : 'fantasy.roster.equipment',
                                    ),
                                })
                            }}
                        </p>
                    </SurfacePanel>
                </Tabs>
            </div>
        </form>
        <template #footer>
            <div class="editor-actions">
                <span v-if="saveError" role="alert">{{ saveError }}</span>
                <Button v-if="quick" variant="ghost" size="sm" :disabled="saving" @click="fullEditor">{{
                    t('fantasy.metrics.full')
                }}</Button>
                <Button size="sm" :disabled="saving" @click="editing = false">{{ t('common.cancel') }}</Button>
                <Button
                    variant="primary"
                    size="sm"
                    type="submit"
                    :form="editorId"
                    :disabled="importer?.busy"
                    :loading="saving"
                    :aria-label="quick ? undefined : t('fantasy.roster.save')"
                >
                    <template #icon><CheckIcon class="zj-icon" /></template>{{ t('common.save') }}
                </Button>
            </div>
        </template>
    </Dialog>
    <ConfirmDialog
        v-if="replacement"
        :open="true"
        :title="t('fantasy.assets.replaceTitle')"
        :description="t('fantasy.assets.replaceHint', { slots: replacement.slots })"
        :confirm-label="t('fantasy.assets.replace')"
        :cancel-label="t('common.cancel')"
        :close-label="t('common.closeDialog')"
        @update:open="replacement = undefined"
        @confirm="applyAssets('equipment', replacement.rows, replacement.focus)"
    />
</template>

<style scoped>
.character-editor.is-lg {
    --_dialog-width: 50rem;
}
.character-editor > :deep(.zj-dialog-frame) {
    block-size: min(740px, calc(100dvh - 34px));
}
.character-editor > :deep(.zj-dialog-frame > .zj-dialog-body) {
    flex: 1;
}
.character-editor :deep(.zj-dialog-header),
.character-editor :deep(.zj-dialog-footer) {
    padding-block: 11px;
    align-items: center;
}
.character-editor :deep(.zj-dialog-close) {
    border-radius: 50%;
    box-shadow: var(--zj-button-secondary-shadow);
}
.character-editor :deep(.zj-dialog-title) {
    font-size: var(--zj-text-body, 14px);
}
.character-editor form,
.character-form {
    block-size: 100%;
}
.character-form {
    position: relative;
    container: character-form / inline-size;
    overflow-wrap: anywhere;
}
.editor-tabs {
    --zj-tabs-track-width: calc(50% - 8px);
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
    gap: 12px;
    block-size: 100%;
}
.editor-tabs :deep([role='tabpanel']) {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    grid-template-rows: minmax(0, 1fr);
    gap: 16px;
}
.game-id {
    display: flex;
    align-items: center;
    gap: 8px;
    position: absolute;
    inset: 0 0 auto auto;
    font-size: var(--zj-text-control, 13px);
}
.game-id input {
    inline-size: 106px;
    min-block-size: 32px;
    text-align: center;
}
.capture-column {
    display: flex;
    flex-direction: column;
    min-height: 0;
    gap: 12px;
    overflow: auto;
    padding: 2px;
}
.capture-column,
.draft-card {
    overscroll-behavior: contain;
}
.draft-card {
    --zj-panel-radius: 22px;
    overflow: auto;
    container: draft / inline-size;
    scrollbar-width: none;
}
.draft-card::-webkit-scrollbar {
    display: none;
    width: 0;
    height: 0;
}
.asset-panel {
    --zj-panel-padding: 0;
    min-block-size: 0;
    overflow: hidden;
}
.editor-actions :deep(.zj-button) {
    border-radius: 99px;
}
.no-asset {
    display: grid;
    place-items: center;
    min-block-size: 100%;
    margin: 0;
    color: var(--zj-muted);
    font-size: var(--zj-text-control, 13px);
}
.character-basics {
    display: grid;
    grid-template-columns: 1fr 1fr 66px 1fr 1fr;
    gap: 8px;
    margin-block-end: 18px;
}
.character-basics > :not(input) {
    grid-column: span 2;
}
.character-basics > :nth-last-child(2) {
    grid-column: 1 / 4;
}
.character-basics > :last-child {
    grid-column: 4 / 6;
}
.character-basics :deep(.zj-field-label) {
    position: absolute;
    clip-path: inset(50%);
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
}
.character-basics :deep(input) {
    min-block-size: 31px;
    font-size: var(--zj-text-control, 13px);
}
.character-basics input[type='number'] {
    text-align: center;
    padding-inline: 2px;
}
.draft-card :deep(input.zj-field-control.is-updated) {
    color: var(--zj-status-success-ink);
    background: var(--zj-status-success-surface);
    box-shadow: none;
}
.draft-card :deep(input.is-updated:focus-visible) {
    outline: 2px solid var(--zj-focus);
}
.editor-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    justify-content: end;
}
.editor-actions [role='alert'] {
    flex: 1 1 200px;
    font-size: var(--zj-text-control, 13px);
    color: var(--zj-status-danger-ink);
}
.editor-actions > :first-child:nth-last-child(3) {
    margin-inline-end: auto;
}
.quick-editor form {
    container: metrics / inline-size;
}
.quick-field {
    display: flex;
    gap: 8px;
    align-items: end;
    justify-content: center;
}
.quick-field > button {
    margin-block-end: 7px;
}
.quick-field :deep(input) {
    color: var(--zj-focus);
}
@container character-form (max-width: 710px) {
    .editor-tabs {
        --zj-tabs-track-width: calc((100% - 10px) * 4 / 9);
    }
    .editor-tabs :deep([role='tabpanel']) {
        grid-template-columns: minmax(0, 4fr) minmax(0, 5fr);
        gap: 10px;
    }
}
@container character-form (max-width: 580px) {
    .game-id {
        position: static;
        margin-block-end: 8px;
    }
    .editor-tabs {
        --zj-tabs-track-width: auto;
        block-size: auto;
        display: block;
    }
    .editor-tabs :deep([role='tabpanel']) {
        display: flex;
        flex-direction: column;
        padding-block: 10px;
    }
    .capture-column,
    .draft-card:not(.asset-panel) {
        overflow: visible;
    }
    .draft-card:not(.asset-panel) {
        padding: 12px;
    }
    .asset-panel {
        block-size: min(620px, 72dvh);
    }
}
</style>
