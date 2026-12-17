<script setup lang="ts">
import { computed } from 'vue'

import { t } from '../../../localization'
import { Button, Disclosure, IconButton, ProgressIndicator, StatusBadge, SurfacePanel, vTooltip } from '../../../ui'
import { ChartLineIcon, ChecklistIcon, CoinsIcon, HistoryIcon, PencilIcon, PlusIcon, TargetIcon, ToolboxIcon, TrashIcon } from '../../../ui/icons'
import GoalProgressRow from './GoalProgressRow.vue'
import { fieldLabel, goalGap } from './goal-options'
import { formatHundredths, type GoalEntry } from './progress'

const props = defineProps<{ entry: GoalEntry; labels: Map<string, string>; disabled: boolean }>()
const emit = defineEmits<{ history: []; update: []; adjust: []; remove: [] }>()
const draft = computed(() => props.entry.record.draft)
const kind = computed(() => t(`fantasy.goals.${props.entry.category}`))
const single = computed(() => props.entry.rule?.rows.length === 1 ? props.entry.rule.rows[0] : undefined)
const icons = { gear: ToolboxIcon, money: CoinsIcon, manual: TargetIcon, level: ChartLineIcon, metric: ChartLineIcon, combo: ChecklistIcon }
const member = (id: string) => props.labels.get(id) ?? t('fantasy.goals.unavailable')
const available = computed(() => draft.value.memberIds.some(id => props.labels.has(id)))
</script>

<template>
  <SurfacePanel as="article" variant="raised" class="goal-card">
    <header>
      <component :is="icons[entry.category]" class="zj-icon" aria-hidden="true" />
      <h2>{{ draft.name }}</h2>
      <StatusBadge :tone="entry.completed ? 'success' : 'neutral'" dot>{{ t(entry.completed ? 'fantasy.goals.met' : 'fantasy.goals.active') }}</StatusBadge>
      <IconButton v-tooltip="t('fantasy.goals.remove')" :icon="TrashIcon" size="sm" :label="t('fantasy.goals.remove')" :disabled="disabled" aria-haspopup="dialog" @click="emit('remove')" />
    </header>
    <div class="summary">
      <ProgressIndicator shape="ring" :percent="entry.percent" :label="t('fantasy.goals.total', { name: draft.name })" />
      <div v-if="draft.kind === 'manual'" class="details">
        <p>{{ t('fantasy.goals.balance', { kind, current: formatHundredths(entry.record.progressHundredths), target: formatHundredths(draft.targetHundredths), unit: draft.unit }) }}</p>
        <small v-if="!entry.completed">{{ t('fantasy.goals.remaining', { amount: formatHundredths(draft.targetHundredths - entry.record.progressHundredths), unit: draft.unit }) }}</small>
        <small v-if="draft.memberIds.length">{{ draft.memberIds.map(member).join('、') }}</small>
      </div>
      <div v-else-if="draft.kind === 'character' && entry.rule" class="details">
        <template v-if="single">
          <p>{{ draft.metric?.name ?? t('fantasy.goals.rank') }} ≥ {{ draft.target }}</p>
          <small v-if="single.value !== null && single.value !== draft.target">{{ goalGap(single.value, draft.target) }}</small>
        </template>
        <p v-else>{{ t('fantasy.goals.threshold', { field: draft.metric?.name ?? t('fantasy.goals.rank'), target: draft.target, met: entry.rule.met, count: entry.rule.applicable }) }}</p>
      </div>
      <p v-else-if="entry.combo">{{ entry.combo.applicable ? t('fantasy.goals.completion', { met: entry.combo.met, count: entry.combo.applicable }) : t('fantasy.goals.inactive') }}</p>
    </div>
    <footer v-if="draft.kind === 'manual'">
      <Button size="sm" variant="ghost" :disabled="disabled" aria-haspopup="dialog" @click="emit('history')">
        <template #icon><HistoryIcon class="zj-icon" /></template>{{ t('fantasy.goals.logs', { count: entry.record.adjustments.length }) }}
      </Button>
      <Button size="sm" :disabled="disabled" aria-haspopup="dialog" @click="emit('adjust')">
        <template #icon><PlusIcon class="zj-icon" /></template>{{ t('fantasy.goals.adjust') }}
      </Button>
    </footer>
    <div v-else-if="entry.rule" class="details">
      <GoalProgressRow v-for="row in entry.rule.rows" :key="row.id" :row="row" :name="member(row.id)" :single="!!single"
        :label="t('fantasy.goals.progress', { name: member(row.id) })" />
    </div>
    <div v-else-if="entry.combo" class="details">
      <Disclosure v-for="group in entry.combo.groups" :key="group.id" :summary="group.applicable ? t('fantasy.goals.group', { name: member(group.id), met: group.met, count: group.applicable }) : [member(group.id), t('fantasy.goals.inactive')].join(' · ')">
        <GoalProgressRow v-for="(row, i) in group.rows" :key="i" :row="row" :name="fieldLabel(row.metric, group.rows)"
          :label="t('fantasy.goals.itemProgress', { name: member(group.id), field: fieldLabel(row.metric, group.rows) })" />
      </Disclosure>
    </div>
    <footer v-if="entry.rule || entry.combo">
      <Button size="sm" variant="ghost" :disabled="disabled || !available" aria-haspopup="dialog" @click="emit('history')">
        <template #icon><HistoryIcon class="zj-icon" /></template>{{ t('fantasy.roster.history') }}
      </Button>
      <Button size="sm" :disabled="disabled || !(entry.rule ?? entry.combo)?.applicable" aria-haspopup="dialog" @click="emit('update')">
        <template #icon><PencilIcon class="zj-icon" /></template>{{ t('fantasy.goals.update') }}
      </Button>
    </footer>
  </SurfacePanel>
</template>

<style scoped>
.goal-card { display: grid; align-content: start; grid-template-columns: minmax(0, 1fr); gap: 12px; padding: 15px 16px; font-size: var(--zj-text-body, 14px); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
header, footer, .summary { display: flex; align-items: center; gap: 8px; }
header > .zj-icon { flex: none; width: 19px; height: 19px; }
header h2 { font-size: var(--zj-text-subtitle, 16px); font-weight: 400; margin: 0 auto 0 0; }
header :deep(.status-badge), .summary > :first-child { flex: none; }
footer { justify-content: space-between; flex-wrap: wrap; }
.summary { gap: 16px; }
.details { display: grid; gap: 6px; min-width: 0; }
p { margin: 0; }
small { font-size: var(--zj-text-control, 13px); color: var(--zj-muted); }
</style>
