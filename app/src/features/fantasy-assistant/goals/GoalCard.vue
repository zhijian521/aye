<script setup lang="ts">
import { computed } from 'vue'

import { t } from '../../../localization'
import { Button, Disclosure, ProgressIndicator, StatusBadge, SurfacePanel, vTooltip } from '../../../ui'
import GoalActions from './GoalActions.vue'
import GoalSymbol from './GoalSymbol.vue'
import GoalResources from './GoalResources.vue'
import { resourceAmount, resourceKeys, type Estimate } from './goal-resources'
import GoalProgressRow from './GoalProgressRow.vue'
import { fieldLabel, goalGap, goalSubtitle } from './goal-options'
import { formatHundredths, type GoalEntry } from './progress'

const props = defineProps<{
    entry: GoalEntry
    labels: Map<string, string>
    emblems: Map<string, string | undefined>
    disabled: boolean
    costs?: Estimate
}>()
const emit = defineEmits<{ history: []; update: [member?: string, field?: string]; resources: [] }>()
const draft = computed(() => props.entry.record.draft)
const kind = computed(() => t(`fantasy.goals.${props.entry.category}`))
const single = computed(() => (props.entry.rule?.rows.length === 1 ? props.entry.rule.rows[0] : undefined))
const subject = computed(() =>
    draft.value.kind === 'character' && !draft.value.metric
        ? `${t('fantasy.goals.rank')} ≥ ${draft.value.target}`
        : goalSubtitle(props.entry),
)
const missing = computed(() => props.costs?.missingFields[0])
const member = (id: string) => props.labels.get(id) ?? t('fantasy.goals.unavailable')
const costSummary = computed(() => {
    const costs = props.costs
    if (!costs) return ''
    return resourceKeys
        .filter((key) => costs.totals[key])
        .map((key) => `${t(`fantasy.goals.resource.${key}`)} ${resourceAmount(key, costs.totals[key])}`)
        .join(' · ')
})
</script>

<template>
    <SurfacePanel as="article" variant="raised" class="goal-card fantasy-panel fantasy-card">
        <header>
            <GoalSymbol :entry="entry" />
            <div class="title">
                <h2>
                    <Button
                        class="name"
                        variant="ghost"
                        size="sm"
                        :disabled="disabled"
                        aria-haspopup="dialog"
                        :title="draft.name"
                        @click="emit('update')"
                    >
                        <span>{{ draft.name }}</span>
                    </Button>
                </h2>
                <small v-if="draft.kind === 'character' && entry.rule">
                    <template v-if="!entry.rule.applicable">{{ t('fantasy.goals.inactive') }}</template>
                    <template v-else-if="single">
                        {{ subject }}
                        <span v-if="single.value !== null && single.value !== draft.target">{{
                            goalGap(single.value, draft.target)
                        }}</span>
                    </template>
                    <template v-else>{{
                        t('fantasy.goals.threshold', { subject, met: entry.rule.met, count: entry.rule.applicable })
                    }}</template>
                </small>
                <small v-else-if="entry.combo">{{
                    entry.combo.applicable
                        ? t('fantasy.goals.completion', { met: entry.combo.met, count: entry.combo.applicable })
                        : t('fantasy.goals.inactive')
                }}</small>
                <small v-else-if="draft.kind === 'manual'">{{
                    t('fantasy.goals.balance', {
                        kind,
                        current: formatHundredths(entry.record.progressHundredths),
                        target: formatHundredths(draft.targetHundredths),
                        unit: draft.unit,
                    })
                }}</small>
            </div>
            <ProgressIndicator
                shape="ring"
                class="total"
                :percent="entry.percent"
                :label="t('fantasy.goals.total', { name: draft.name })"
            />
        </header>
        <div v-if="draft.kind === 'manual'" class="details">
            <ProgressIndicator aria-hidden="true" label="" :percent="entry.percent" />
            <small v-if="!entry.completed">{{
                t('fantasy.goals.remaining', {
                    amount: formatHundredths(draft.targetHundredths - entry.record.progressHundredths),
                    unit: draft.unit,
                })
            }}</small>
            <small v-if="draft.memberIds.length">{{ draft.memberIds.map(member).join('、') }}</small>
        </div>
        <div v-else-if="entry.rule" class="details">
            <GoalProgressRow
                v-for="row in entry.rule.rows"
                :key="row.id"
                :row="row"
                :name="member(row.id)"
                :emblem="emblems.get(row.id)"
                :label="t('fantasy.goals.progress', { name: member(row.id) })"
                :editable="!disabled && row.state !== 'inactive'"
                @edit="emit('update', row.id)"
            />
        </div>
        <div v-else-if="entry.combo" class="details">
            <Disclosure
                v-for="group in entry.combo.groups"
                :key="group.id"
                :summary="
                    group.applicable
                        ? t('fantasy.goals.group', { name: member(group.id), met: group.met, count: group.applicable })
                        : [member(group.id), t('fantasy.goals.inactive')].join(' · ')
                "
            >
                <GoalProgressRow
                    v-for="(row, i) in group.rows"
                    :key="i"
                    :row="row"
                    :name="fieldLabel(row.metric, group.rows)"
                    :label="
                        t('fantasy.goals.itemProgress', {
                            name: member(group.id),
                            field: fieldLabel(row.metric, group.rows),
                        })
                    "
                />
            </Disclosure>
        </div>
        <footer>
            <StatusBadge
                v-if="entry.completed || draft.kind === 'manual'"
                :tone="entry.completed ? 'success' : 'neutral'"
                dot
            >
                {{ t(entry.completed ? 'fantasy.goals.met' : 'fantasy.goals.active') }}
            </StatusBadge>
            <Button
                v-else-if="costs && costSummary"
                v-tooltip="costSummary"
                class="costs"
                size="sm"
                variant="ghost"
                aria-haspopup="dialog"
                :aria-label="t('fantasy.goals.resourceDetails') + ' · ' + costSummary"
                :disabled="disabled"
                @click="emit('resources')"
            >
                <GoalResources :estimate="costs" inline />
            </Button>
            <Button
                v-else-if="missing"
                v-tooltip="t('fantasy.goals.fillMissing')"
                variant="ghost"
                size="sm"
                :disabled="disabled"
                aria-haspopup="dialog"
                @click="emit('update', missing.memberId, missing.fieldKey)"
            >
                {{ t('fantasy.goals.backfill') }}
            </Button>
            <GoalActions
                :record="entry.record"
                :disabled="disabled"
                :has-member="draft.memberIds.some((id) => labels.has(id))"
                @update="emit('update')"
                @history="emit('history')"
            />
        </footer>
    </SurfacePanel>
</template>

<style scoped>
.goal-card {
    display: grid;
    container: card / inline-size;
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    gap: 8px;
    font-size: var(--zj-text-control);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
}
header,
footer {
    display: flex;
    align-items: center;
    gap: 7px;
}
header :deep(.symbol) {
    inline-size: 32px;
    block-size: 32px;
}
.title {
    flex: 1;
    min-inline-size: 0;
}
.title h2 {
    font-size: var(--zj-text-section);
    font-weight: 400;
    margin: 0;
}
.name {
    padding: 0;
    min-block-size: 0;
    font-size: inherit;
    text-align: start;
}
.name span {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
}
.total {
    flex: none;
    inline-size: 43px;
}
.total :deep(.readout) {
    font-size: var(--zj-text-caption);
}
footer {
    border-block-start: 1px solid var(--zj-border);
    padding-block-start: 5px;
}
footer > :last-child {
    margin-inline-start: auto;
}
.details {
    display: grid;
    gap: 1px;
    min-width: 0;
}
.details > small {
    margin-block-start: 4px;
}
.costs {
    padding: 0;
    min-inline-size: 0;
    text-align: start;
}
small {
    font-size: var(--zj-text-caption);
    color: var(--zj-muted);
}
</style>
