<script setup lang="ts">
import { computed, nextTick, ref, useId } from 'vue'

import type { CharacterProfile } from '../../../contracts/characters'
import type { GoalGrowthUpdate } from '../../../contracts/goals'
import { t } from '../../../localization'
import { Button, IconButton, SegmentedControl, TextField } from '../../../ui'
import { MinusIcon, PlusIcon } from '../../../ui/icons'
import { schoolEmblems } from '../game-asset-catalog'
import { metricLimit } from '../characters/metrics'
import { fieldLabel, goalGap } from './goal-options'
import { goalProgress, goalRequirements, progressFieldKey, type GoalEntry } from './progress'
import { estimate } from './goal-resources'
import GoalResources from './GoalResources.vue'
import GoalTools from './GoalTools.vue'
import GoalFormDialog from './GoalFormDialog.vue'

const props = defineProps<{
    entry: GoalEntry
    entries: GoalEntry[]
    characters: CharacterProfile[]
    labels: Map<string, string>
    working: boolean
    error: string
    initialMember?: string
    initialField?: string
}>()
const emit = defineEmits<{
    save: [updates: GoalGrowthUpdate[]]
    edit: []
    history: [member: string]
    resources: []
    remove: []
}>()
const open = defineModel<boolean>('open', { required: true })
const formId = useId()
// 保存时沿用打开弹窗时的版本。未填项目不参与写入，明确填写的 0 是有效数值。
const revisions = new Map(props.characters.map((p) => [p.draft.id, p.revision]))
const emblems = new Map(props.characters.map(({ draft }) => [draft.id, schoolEmblems.get(draft.school)]))
const groups = props.entry.combo?.groups ?? props.entry.rule?.rows.map((row) => ({ id: row.id, rows: [row] })) ?? []
const members = ref(
    groups.map(({ id, rows }) => ({
        id,
        name: props.labels.get(id) ?? t('fantasy.goals.unavailable'),
        fields: rows.map((row) => ({
            ...row,
            input: '',
            label: fieldLabel(row.metric, rows),
            min: row.metric ? 0 : 1,
            max: row.metric ? metricLimit(row.metric) : 200,
        })),
    })),
)
const person = ref(props.initialMember || members.value[0]?.id || '')
const initialFields = members.value.find((member) => member.id === person.value)?.fields ?? []
const first =
    (props.initialField &&
        initialFields.find((field) => progressFieldKey(person.value, field.metric) === props.initialField)) ||
    (props.initialMember && initialFields.find((field) => field.state === 'unknown')) ||
    initialFields.find((field) => field.state !== 'inactive')
const preview = computed(() =>
    members.value.map((member) => ({
        ...member,
        fields: member.fields.map((field) => {
            const raw = field.input.trim()
            const parsed = Number(raw)
            const value = raw ? parsed : field.value
            const invalid = !!raw && (!/^\d+$/.test(raw) || parsed < field.min || parsed > field.max)
            const hint = invalid
                ? t('fantasy.goals.limitHint', { min: field.min, max: field.max })
                : field.state === 'inactive'
                  ? t(`fantasy.goals.${field.reason}`)
                  : value === null
                    ? t('fantasy.goals.unknown')
                    : goalGap(value, field.target)
            return {
                ...field,
                autofocus: first === field,
                next: value,
                changed: !invalid && value !== field.value,
                invalid,
                hint,
            }
        }),
    })),
)
const dirty = computed(() =>
    preview.value.some((member) => member.fields.some((field) => field.invalid || field.changed)),
)
const changeCount = computed(() =>
    preview.value.reduce((n, member) => n + member.fields.filter((field) => field.changed).length, 0),
)
const hiddenError = computed(
    () =>
        props.entry.combo &&
        preview.value.find((member) => member.id !== person.value && member.fields.some((field) => field.invalid)),
)
async function showError(id: string) {
    person.value = id
    await nextTick()
    const index = preview.value.findIndex((member) => member.id === id)
    document
        .getElementById(formId)
        ?.querySelectorAll('fieldset')
        [index]?.querySelector<HTMLElement>('input[aria-invalid="true"]')
        ?.focus()
}

function step(m: number, i: number, delta: number) {
    const field = preview.value[m].fields[i]
    if (props.working || field.invalid || field.next === null) return
    const next = field.next + delta
    if (next >= field.min && next <= field.max) members.value[m].fields[i].input = String(next)
}

const updates = computed(() => {
    const result: GoalGrowthUpdate[] = []
    for (const { id, fields } of preview.value) {
        const changes: GoalGrowthUpdate['changes'] = []
        for (const field of fields) {
            if (field.invalid) return []
            if (field.state !== 'inactive' && field.next !== null && field.next !== field.value) {
                changes.push({ metric: field.metric, value: field.next })
            }
        }
        const expectedRevision = revisions.get(id)
        if (expectedRevision && changes.length) result.push({ characterId: id, expectedRevision, changes })
    }
    return result
})
const linkedCount = computed(() => {
    const changed = new Set(
        updates.value.flatMap((update) =>
            update.changes.map(({ metric }) => progressFieldKey(update.characterId, metric)),
        ),
    )
    if (!changed.size) return 0
    return props.entries.filter(
        (entry) =>
            entry.record.draft.id !== props.entry.record.draft.id &&
            goalRequirements(entry).some(
                (row) => row.state !== 'inactive' && changed.has(progressFieldKey(row.id, row.metric)),
            ),
    ).length
})
const bumpable = computed(() =>
    preview.value.flatMap((member, m) => {
        if (props.entry.combo && member.id !== person.value) return []
        return member.fields.flatMap((field, i) =>
            field.state !== 'inactive' &&
            !field.invalid &&
            field.next !== null &&
            field.next < Math.min(field.target, field.max)
                ? [{ m, i, next: field.next + 1 }]
                : [],
        )
    }),
)
function increment() {
    for (const { m, i, next } of bumpable.value) members.value[m].fields[i].input = String(next)
}

function leaveProgress(action: 'edit' | 'remove') {
    for (const member of members.value) for (const field of member.fields) field.input = ''
    if (action === 'edit') emit('edit')
    else emit('remove')
}

const before = computed(() => estimate([props.entry]))
const projection = computed(() => {
    if (!updates.value.length) return undefined
    const next = props.characters.map((profile) => {
        const update = updates.value.find((row) => row.characterId === profile.draft.id)
        if (!update) return profile
        const draft = { ...profile.draft, metrics: profile.draft.metrics.slice() }
        for (const { metric, value } of update.changes) {
            if (!metric) draft.level = value
            else
                draft.metrics = [
                    ...draft.metrics.filter((row) => row.group !== metric.group || row.name !== metric.name),
                    { ...metric, value },
                ]
        }
        return { ...profile, draft }
    })
    const entry = goalProgress(props.entry.record, next)
    const resources = estimate([entry])
    const comparable = before.value.missing === resources.missing && before.value.unsupported === resources.unsupported
    return { entry, resources, comparable }
})
</script>

<template>
    <GoalFormDialog
        v-model:open="open"
        :title="t('fantasy.goals.update')"
        :description="entry.record.draft.name"
        size="lg"
        :working="working"
        :dirty="dirty"
        :form-id="formId"
        :save-label="t('fantasy.goals.saveGrowth')"
        :save-disabled="!updates.length"
        :error="error"
        removable
        @remove="leaveProgress('remove')"
    >
        <template #default="{ request }">
            <form :id="formId" @submit.prevent="updates.length && emit('save', updates)">
                <GoalTools
                    :working="working"
                    :history-disabled="!members.some((member) => labels.has(member.id))"
                    @resources="emit('resources')"
                    @history="emit('history', person)"
                    @edit="request(() => leaveProgress('edit'))"
                >
                    <Button class="bump" size="sm" :disabled="!bumpable.length || working" @click="increment">{{
                        t('fantasy.goals.plusOne')
                    }}</Button>
                </GoalTools>
                <SegmentedControl
                    v-if="entry.combo"
                    v-model="person"
                    :label="t('fantasy.goals.byMember')"
                    :options="members.map((member) => ({ value: member.id, label: member.name }))"
                />
                <div class="fields">
                    <fieldset
                        v-for="(member, m) in preview"
                        v-show="!entry.combo || member.id === person"
                        :key="member.id"
                        :class="{ combo: entry.combo }"
                        :aria-label="member.name"
                        :disabled="working"
                    >
                        <div
                            v-for="(field, i) in member.fields"
                            :key="i"
                            class="field"
                            :class="{ changed: field.changed }"
                        >
                            <div class="readout">
                                <span class="field-name">
                                    <img
                                        v-if="!entry.combo && emblems.get(member.id)"
                                        :src="emblems.get(member.id)"
                                        alt=""
                                    />
                                    {{ entry.combo ? field.label : member.name }}
                                </span>
                                <small
                                    >{{ field.value ?? '—'
                                    }}<template v-if="field.changed"> → {{ field.next }}</template> /
                                    {{ field.target }}</small
                                >
                                <small
                                    :id="`${formId}-${m}-${i}`"
                                    :class="{ invalid: field.invalid }"
                                    :role="field.invalid ? 'alert' : undefined"
                                    >{{ field.hint }}</small
                                >
                            </div>
                            <div v-if="field.state !== 'inactive'" class="stepper">
                                <IconButton
                                    :icon="MinusIcon"
                                    size="sm"
                                    :label="t('fantasy.goals.decrease', { name: member.name, field: field.label })"
                                    :disabled="field.invalid || field.next === null || field.next <= field.min"
                                    @click="step(m, i, -1)"
                                />
                                <TextField
                                    v-model="members[m].fields[i].input"
                                    :label="t('fantasy.goals.newValue', { name: member.name, field: field.label })"
                                    :placeholder="t('fantasy.goals.noChange')"
                                    inputmode="numeric"
                                    maxlength="9"
                                    :autofocus="field.autofocus"
                                    :aria-invalid="field.invalid"
                                    :aria-describedby="`${formId}-${m}-${i}`"
                                    @keydown.up.prevent="step(m, i, 1)"
                                    @keydown.down.prevent="step(m, i, -1)"
                                />
                                <IconButton
                                    :icon="PlusIcon"
                                    size="sm"
                                    :label="t('fantasy.goals.increase', { name: member.name, field: field.label })"
                                    :disabled="field.invalid || field.next === null || field.next >= field.max"
                                    @click="step(m, i, 1)"
                                />
                            </div>
                        </div>
                    </fieldset>
                </div>
                <div v-if="projection" class="projection">
                    <p>
                        {{ t('fantasy.goals.afterSave', { current: entry.percent, next: projection.entry.percent }) }}
                    </p>
                    <p v-if="linkedCount">{{ t('fantasy.goals.linkedCount', { count: linkedCount }) }}</p>
                    <p v-if="!projection.comparable">{{ t('fantasy.goals.changedCoverage') }}</p>
                    <GoalResources
                        :estimate="projection.resources"
                        :before="projection.comparable ? before : undefined"
                        :aria-label="t('fantasy.goals.remainingCost')"
                        role="group"
                    />
                </div>
            </form>
        </template>
        <template #status>
            <Button v-if="hiddenError" size="sm" class="invalid" @click="showError(hiddenError.id)">{{
                t('fantasy.goals.fixMember', { member: hiddenError.name })
            }}</Button>
            <small v-else-if="changeCount">{{ t('fantasy.goals.changedFields', { count: changeCount }) }}</small>
        </template>
    </GoalFormDialog>
</template>

<style scoped>
form {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
    font-size: var(--zj-text-body);
    font-variant-numeric: tabular-nums;
    container: progress / inline-size;
}
.bump {
    margin-inline-start: auto;
}
.fields,
.combo {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 390px), 1fr));
    gap: 10px;
}
.combo {
    grid-column: 1 / -1;
}
.projection {
    display: grid;
    gap: 6px;
    border-radius: var(--zj-radius);
    padding: 12px;
    background: var(--zj-panel-quiet-background);
}
p,
small {
    margin: 0;
    color: var(--zj-muted);
    font-size: var(--zj-text-control);
}
fieldset {
    min-width: 0;
    border: 0;
    padding: 0;
    margin: 0;
    overflow-wrap: anywhere;
}
.field {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 160px;
    gap: 10px;
    align-items: center;
    padding: 12px 10px 12px 14px;
    background: var(--zj-panel-quiet-background);
    border: 1px solid var(--zj-border);
    border-radius: var(--zj-radius);
}
.field.changed {
    background: color-mix(in srgb, var(--zj-control-on) 9%, transparent);
}
.field.changed .readout small:first-of-type {
    color: var(--zj-ink);
}
.field-name {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-basis: 100%;
}
.field-name img {
    flex: none;
    inline-size: 20px;
    block-size: 20px;
}
.stepper {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 4px;
}
.readout {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px 10px;
}
.field :deep(.zj-field-label) {
    position: absolute;
    clip-path: inset(50%);
    width: 1px;
    height: 1px;
    overflow: hidden;
}
.field :deep(input) {
    text-align: center;
}
.invalid {
    color: var(--zj-status-danger-ink);
    font-size: var(--zj-text-control);
}
@container progress (max-width: 360px) {
    .field {
        grid-template-columns: minmax(0, 1fr);
    }
}
</style>
