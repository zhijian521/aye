<script setup lang="ts">
import { computed, nextTick, ref, useId } from 'vue'

import type { CharacterProfile } from '../../../contracts/characters'
import type { ComboGoalItem, GoalDraft } from '../../../contracts/goals'
import { t } from '../../../localization'
import { Button, Checkbox, IconButton, SegmentedControl, SelectField, TextField, vTooltip } from '../../../ui'
import { PlusIcon, TrashIcon } from '../../../ui/icons'
import { metricLimit, metricNames } from '../characters/metrics'
import { goalModes, metricChoices, targetNumber } from './goal-options'
import { characterProgress, parseHundredths } from './progress'
import GoalFormDialog from './GoalFormDialog.vue'

const props = defineProps<{
    characters: CharacterProfile[]
    labels: Map<string, string>
    working: boolean
    error: string
    draft?: GoalDraft
}>()
const emit = defineEmits<{ save: [draft: GoalDraft] }>()
const open = defineModel<boolean>('open', { required: true })
const formId = useId()
const saved = props.draft
const id = saved?.id ?? crypto.randomUUID()
const name = ref(saved?.name ?? '')
const mode = ref<ReturnType<typeof goalModes>[number]['value']>(
    saved?.kind === 'manual'
        ? (saved.category ?? 'manual')
        : saved?.kind === 'combo'
          ? 'combo'
          : saved?.kind === 'character'
            ? saved.metric
                ? 'metric'
                : 'level'
            : 'manual',
)
const target = ref(
    saved?.kind === 'manual'
        ? String(saved.targetHundredths / 100)
        : saved?.kind === 'character'
          ? String(saved.target)
          : '',
)
const unit = ref(saved?.kind === 'manual' ? saved.unit : '')
const currency = ref(saved?.kind === 'manual' && saved.category === 'money' ? saved.unit : '万')
const members = ref<string[]>(saved?.memberIds.slice() ?? [])
const fieldKey = (field: ComboGoalItem['metric']) => (field ? field.group + ':' + field.name : ':level')
const metricKey = ref(saved?.kind === 'character' && saved.metric ? fieldKey(saved.metric) : '')
const invalid = ref('')
const modes = computed(goalModes)
const manual = computed(() => ['manual', 'money', 'gear'].includes(mode.value))
const rosterOptions = computed(() =>
    props.characters.map(({ draft }) => ({ value: draft.id, label: props.labels.get(draft.id) ?? draft.name })),
)
const selected = computed(() => props.characters.filter((p) => members.value.includes(p.draft.id)))
const options = computed(() => metricChoices(selected.value))
const metric = computed(() =>
    mode.value === 'metric' ? options.value.find((o) => o.value === metricKey.value)?.metric : null,
)
const current = computed(() => {
    if (manual.value || !selected.value.length || metric.value === undefined) return ''
    const field = metric.value
    const limit = field ? metricLimit(field) : 200
    const { rows } = characterProgress(
        { id, kind: 'character', name: name.value, memberIds: members.value, metric: field, target: limit },
        selected.value,
    )
    const value = rows
        .map((row) => {
            const actual = row.value ?? t(`fantasy.goals.${row.reason ?? 'unknown'}`)
            return rows.length === 1 ? actual : `${props.labels.get(row.id) ?? row.name} ${actual}`
        })
        .join(' · ')
    return t('fantasy.goals.current', { value }) + (limit === 999_999_999 ? '' : t('fantasy.goals.cap', { limit }))
})
const newItem = (index: number) => ({
    characterId: rosterOptions.value[index]?.value ?? rosterOptions.value[0]?.value ?? '',
    metricKey: rosterOptions.value[index] ? ':level' : '',
    target: '',
})
const combo = ref(
    saved?.kind === 'combo'
        ? saved.items.map((item) => ({
              characterId: item.characterId,
              metricKey: fieldKey(item.metric),
              target: String(item.target),
          }))
        : [newItem(0), newItem(1)],
)
const comboMember = ref(combo.value[0]?.characterId ?? '')
const activeItems = computed(() =>
    combo.value.flatMap((item, index) => (item.characterId === comboMember.value ? [{ item, index }] : [])),
)
const comboMembers = computed(() =>
    [...new Set(combo.value.map((row) => row.characterId).filter(Boolean))].map((id) => ({
        value: id,
        label: props.labels.get(id) ?? t('fantasy.goals.unavailable'),
    })),
)
const formState = () =>
    JSON.stringify([
        name.value,
        mode.value,
        target.value,
        unit.value,
        currency.value,
        members.value,
        metricKey.value,
        combo.value,
    ])
const initialState = formState()
const dirty = computed(() => formState() !== initialState)

function addComboItem() {
    if (!comboMember.value || combo.value.length >= 150) return
    combo.value.push({ characterId: comboMember.value, metricKey: ':level', target: '' })
    changeMember(combo.value.length - 1)
}

function selectComboMember(member: string) {
    if (!member || combo.value.length >= 150) return
    comboMember.value = member
    if (!combo.value.some((item) => item.characterId === member)) addComboItem()
}

function removeComboItem(index: number) {
    combo.value.splice(index, 1)
    if (!combo.value.some((row) => row.characterId === comboMember.value))
        comboMember.value = combo.value[0]?.characterId ?? ''
}

const copyItems = computed(() => {
    const source = combo.value.filter((row) => row.characterId === comboMember.value && row.metricKey)
    const schools = new Map(props.characters.map(({ draft }) => [draft.id, draft.school]))
    const sourceSkills = metricNames('school-skills', schools.get(comboMember.value) ?? '')
    const additions: { index: number; row: (typeof combo.value)[number] }[] = []
    let length = combo.value.length
    for (const role of comboMembers.value) {
        if (role.value === comboMember.value) continue
        const destinationSkills = metricNames('school-skills', schools.get(role.value) ?? '')
        // 新建时自动生成的空行可以复用。已选择项目或已填数字的行保留原样。
        const empty: number[] = []
        const used = new Set<string>()
        combo.value.forEach((item, index) => {
            if (item.characterId !== role.value) return
            if (!item.target.trim() && (!item.metricKey || item.metricKey === ':level')) empty.push(index)
            else used.add(item.metricKey)
        })
        for (const row of source) {
            if (!empty.length && length >= 150) break
            let key = row.metricKey
            if (key.startsWith('school-skills:')) {
                const index = sourceSkills.indexOf(key.slice('school-skills:'.length))
                const name = destinationSkills[index]
                if (name) key = 'school-skills:' + name
            }
            const field = comboOptions.value.get(role.value)?.find((option) => option.value === key)
            if (!field || used.has(key) || targetNumber(row.target, field.metric) === undefined) continue
            additions.push({
                index: empty.shift() ?? length++,
                row: { characterId: role.value, metricKey: key, target: row.target },
            })
            used.add(key)
        }
    }
    return additions
})
function copyToMembers() {
    for (const { index, row } of copyItems.value) combo.value[index] = row
}
const comboOptions = computed(
    () =>
        new Map(
            props.characters.map((profile) => [
                profile.draft.id,
                [{ value: ':level', metric: null, label: t('fantasy.goals.rank') }, ...metricChoices([profile])],
            ]),
        ),
)

function itemOptions(index: number) {
    const item = combo.value[index]
    const used = new Set(
        combo.value.filter((row) => row !== item && row.characterId === item.characterId).map((row) => row.metricKey),
    )
    return (
        comboOptions.value.get(item.characterId)?.map((option) => ({ ...option, disabled: used.has(option.value) })) ??
        []
    )
}

function changeMember(index: number) {
    const row = combo.value[index]
    if (!itemOptions(index).some((option) => option.value === row.metricKey && !option.disabled)) row.metricKey = ''
}

function toggle(id: string, checked: boolean) {
    members.value = checked ? [...members.value, id] : members.value.filter((value) => value !== id)
    if (!options.value.some((o) => o.value === metricKey.value)) metricKey.value = ''
}

function save() {
    const identity = { id, name: name.value.trim(), memberIds: members.value.slice() }
    invalid.value = ''
    if (!identity.name) {
        const field =
            metric.value?.name ?? (mode.value === 'level' ? t('fantasy.goals.rank') : t(`fantasy.goals.${mode.value}`))
        identity.name = (mode.value === 'combo' ? t('fantasy.goals.combo') : `${field} · ${target.value}`).slice(0, 60)
    }
    if (manual.value) {
        const category = mode.value === 'money' || mode.value === 'gear' ? mode.value : undefined
        const targetHundredths = parseHundredths(target.value)
        const measure = category === 'gear' ? '件' : category === 'money' ? currency.value : unit.value.trim()
        if (targetHundredths === null || targetHundredths < 0 || !measure) {
            invalid.value = t('fantasy.goals.badManual')
            return
        }
        emit('save', { ...identity, kind: 'manual', category, unit: measure, targetHundredths })
    } else if (mode.value === 'combo') {
        const items: ComboGoalItem[] = []
        const keys = new Set<string>()
        for (const row of combo.value) {
            const field = comboOptions.value.get(row.characterId)?.find((o) => o.value === row.metricKey)?.metric
            const previous =
                saved?.kind === 'combo'
                    ? saved.items.find(
                          (item) =>
                              item.characterId === row.characterId &&
                              fieldKey(item.metric) === row.metricKey &&
                              String(item.target) === row.target,
                      )
                    : undefined
            const value = previous?.target ?? (field === undefined ? undefined : targetNumber(row.target, field))
            const key = JSON.stringify([row.characterId, row.metricKey])
            if ((!previous && field === undefined) || value === undefined || keys.has(key)) {
                invalid.value = t('fantasy.goals.badCombo')
                comboMember.value = row.characterId
                const selector = field === undefined || keys.has(key) ? 'select' : 'input'
                const index = combo.value.indexOf(row)
                void nextTick(() =>
                    document
                        .getElementById(formId)
                        ?.querySelector<HTMLElement>(`[data-item="${index}"] ${selector}`)
                        ?.focus(),
                )
                return
            }
            keys.add(key)
            items.push({
                characterId: row.characterId,
                metric: previous ? previous.metric : (field ?? null),
                target: value,
            })
        }
        if (items.length < 2) {
            invalid.value = t('fantasy.goals.badCombo')
            return
        }
        emit('save', {
            ...identity,
            kind: 'combo',
            memberIds: [...new Set(items.map((item) => item.characterId))],
            items,
        })
    } else {
        const field = metric.value
        const unchanged =
            saved?.kind === 'character' &&
            fieldKey(saved.metric) === (mode.value === 'level' ? ':level' : metricKey.value) &&
            String(saved.target) === target.value
        const value = unchanged ? saved.target : field === undefined ? undefined : targetNumber(target.value, field)
        if (!members.value.length || (!unchanged && field === undefined) || value === undefined) {
            invalid.value = t('fantasy.goals.badTarget')
            return
        }
        emit('save', {
            ...identity,
            kind: 'character',
            metric: unchanged ? saved.metric : (field ?? null),
            target: value,
        })
    }
}
</script>

<template>
    <GoalFormDialog
        v-model:open="open"
        :title="t(draft ? 'fantasy.goals.edit' : 'fantasy.goals.create')"
        size="lg"
        :working="working"
        :dirty="dirty"
        :form-id="formId"
        :save-label="t('fantasy.goals.save')"
        :error="invalid || error"
    >
        <form :id="formId" @submit.prevent="save">
            <fieldset :disabled="working" :class="{ 'single-head': saved && saved.kind !== 'character' }">
                <TextField
                    v-model="name"
                    :label="t('fantasy.goals.name')"
                    maxlength="60"
                    :placeholder="t('fantasy.goals.autoName')"
                    autofocus
                />
                <SelectField
                    v-if="!saved || saved.kind === 'character'"
                    v-model="mode"
                    :label="t('fantasy.goals.source')"
                    :options="
                        saved ? modes.filter((option) => option.value === 'level' || option.value === 'metric') : modes
                    "
                    @update:model-value="invalid = ''"
                />
                <div v-if="mode === 'combo'" class="wide" role="group" :aria-label="t('fantasy.goals.items')">
                    <span v-if="!characters.length">{{ t('fantasy.goals.noRoles') }}</span>
                    <div class="combo-controls">
                        <SegmentedControl
                            v-if="comboMembers.length"
                            v-model="comboMember"
                            :label="t('fantasy.goals.byMember')"
                            :options="comboMembers"
                        />
                        <SelectField
                            v-if="rosterOptions.some((role) => !comboMembers.some((item) => item.value === role.value))"
                            :disabled="combo.length >= 150"
                            :model-value="''"
                            :label="t('fantasy.goals.addMember')"
                            :options="
                                rosterOptions.filter((role) => !comboMembers.some((item) => item.value === role.value))
                            "
                            :placeholder="t('fantasy.goals.addMember')"
                            truncate
                            @update:model-value="selectComboMember"
                        />
                    </div>
                    <div class="combo-fields">
                        <div v-for="({ item, index }, i) in activeItems" :key="index" class="item" :data-item="index">
                            <SelectField
                                v-model="item.metricKey"
                                :label="t('fantasy.goals.metricN', { n: i + 1 })"
                                :options="itemOptions(index)"
                                :placeholder="t('fantasy.goals.choose')"
                                truncate
                            />
                            <TextField
                                v-model="item.target"
                                :label="t('fantasy.goals.targetN', { n: i + 1 })"
                                inputmode="numeric"
                                maxlength="9"
                            />
                            <IconButton
                                :icon="TrashIcon"
                                :disabled="combo.length <= 2"
                                :label="t('fantasy.goals.removeN', { n: i + 1 })"
                                @click="removeComboItem(index)"
                            />
                        </div>
                    </div>
                    <div class="combo-actions">
                        <Button size="sm" :disabled="!characters.length || combo.length >= 150" @click="addComboItem">
                            <template #icon><PlusIcon class="zj-icon" /></template>{{ t('fantasy.goals.addItem') }}
                        </Button>
                        <Button
                            v-if="comboMembers.length > 1"
                            v-tooltip="t('fantasy.goals.copyComboHint')"
                            size="sm"
                            variant="ghost"
                            :disabled="!copyItems.length"
                            @click="copyToMembers"
                            >{{ t('fantasy.goals.copyCombo') }}</Button
                        >
                    </div>
                </div>
                <template v-else>
                    <div class="wide" role="group" :aria-label="t('fantasy.goals.members')">
                        <div class="member-head">
                            <span class="zj-field-label">{{
                                t(manual ? 'fantasy.goals.optional' : 'fantasy.goals.participants')
                            }}</span>
                            <Button
                                v-if="rosterOptions.length"
                                size="sm"
                                variant="ghost"
                                @click="
                                    members = rosterOptions.every((role) => members.includes(role.value))
                                        ? []
                                        : rosterOptions.map((role) => role.value)
                                "
                            >
                                {{
                                    t(
                                        rosterOptions.every((role) => members.includes(role.value))
                                            ? 'fantasy.goals.clearMembers'
                                            : 'fantasy.goals.allMembers',
                                    )
                                }}
                            </Button>
                        </div>
                        <div class="members">
                            <span v-if="!characters.length">{{ t('fantasy.goals.noRoles') }}</span>
                            <Checkbox
                                v-for="role in rosterOptions"
                                :key="role.value"
                                :model-value="members.includes(role.value)"
                                :label="role.label"
                                @update:model-value="toggle(role.value, $event)"
                            />
                        </div>
                    </div>
                    <TextField
                        v-if="mode === 'manual'"
                        v-model="unit"
                        :label="t('fantasy.goals.unit')"
                        maxlength="60"
                        :readonly="!!draft"
                        required
                    />
                    <SelectField
                        v-else-if="mode === 'money'"
                        v-model="currency"
                        :label="t('fantasy.goals.unit')"
                        :options="[
                            { label: '万', value: '万' },
                            { label: '元', value: '元' },
                        ]"
                        :disabled="!!draft"
                    />
                    <TextField v-else-if="mode === 'gear'" model-value="件" :label="t('fantasy.goals.unit')" readonly />
                    <SelectField
                        v-else-if="mode === 'metric'"
                        v-model="metricKey"
                        :label="t('fantasy.goals.field')"
                        :options="options"
                        :placeholder="t('fantasy.goals.choose')"
                        :disabled="!members.length"
                        truncate
                        required
                    />
                    <TextField
                        v-model="target"
                        :label="t('fantasy.goals.target')"
                        :inputmode="manual ? 'decimal' : 'numeric'"
                        maxlength="13"
                        required
                    />
                    <span v-if="current" class="current">{{ current }}</span>
                </template>
            </fieldset>
        </form>
    </GoalFormDialog>
</template>

<style scoped>
form {
    container: editor / inline-size;
}
fieldset {
    display: grid;
    gap: 14px;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    border: 0;
    margin: 0;
    padding: 0;
    min-width: 0;
}
.wide,
.current,
.single-head > :first-child {
    grid-column: 1 / -1;
}
.current {
    overflow-wrap: anywhere;
    line-height: 1.7;
}
.members {
    display: grid;
    gap: 10px;
    padding: 12px;
    margin-top: 6px;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 160px), 1fr));
    max-height: 145px;
    overflow: auto;
    background: var(--zj-panel-quiet-background);
    border-radius: var(--zj-radius);
}
.current,
.members {
    font-size: var(--zj-text-control, 13px);
    color: var(--zj-muted);
}
.combo-controls,
.combo-actions {
    display: flex;
    align-items: end;
    flex-wrap: wrap;
    gap: 10px;
}
.combo-controls {
    justify-content: space-between;
}
.combo-controls :deep(.zj-field) {
    inline-size: 200px;
}
.combo-controls :deep(.zj-field-label) {
    position: absolute;
    clip-path: inset(50%);
    width: 1px;
    height: 1px;
    overflow: hidden;
}
.combo-fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 390px), 1fr));
    gap: 12px 20px;
    margin-block: 14px;
}
.member-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
}
.item {
    display: grid;
    align-items: end;
    grid-template-columns: minmax(0, 1.7fr) minmax(72px, 0.7fr) auto;
    gap: 8px;
}
@container editor (max-width: 500px) {
    fieldset {
        grid-template-columns: minmax(0, 1fr);
    }
}
</style>
