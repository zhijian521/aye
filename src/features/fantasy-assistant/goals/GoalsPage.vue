<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef } from 'vue'

import type { CharacterProfile, CharacterStore } from '../../../contracts/characters'
import type { GoalDraft, GoalGrowthUpdate, GoalRecord, GoalStore } from '../../../contracts/goals'
import { activeLocale, t } from '../../../localization'
import { Button, ConfirmDialog, createMessageQueue, DateTimeField, Dialog, IconButton, MessageHost, PageHeading, SearchField, SegmentedControl, SelectField, SurfacePanel, TextField, vTooltip } from '../../../ui'
import { PlusIcon, RefreshIcon } from '../../../ui/icons'
import CharacterHistory from '../characters/CharacterHistory.vue'
import { profileLabel } from '../characters/roster'
import { today } from '../earnings/earnings-ledger'
import GoalCard from './GoalCard.vue'
import GoalEditor from './GoalEditor.vue'
import GoalGrowth from './GoalGrowth.vue'
import GoalHistory from './GoalHistory.vue'
import { goalModes } from './goal-options'
import { formatHundredths, goalProgress, parseHundredths } from './progress'

const props = defineProps<{ title: string; store?: GoalStore; characterStore?: CharacterStore }>()
const page = ref<HTMLElement>()
const records = shallowRef<GoalRecord[]>([])
const characters = shallowRef<CharacterProfile[]>([])
const loading = ref(false)
const working = ref(false)
const loadError = ref('')
const error = ref('')
const messages = createMessageQueue()
const creating = ref(false)
const adjustmentOpen = ref(false)
const historyOpen = ref(false)
const growthOpen = ref(false)
const removing = ref(false)
const removingAdjustmentId = ref('')
const selected = ref('')
const current = computed(() => records.value.find(record => record.draft.id === selected.value))
const adjustment = ref({ id: '', delta: '', note: '', occurredOn: '' })
const projected = computed(() => {
  const delta = parseHundredths(adjustment.value.delta)
  const record = current.value
  if (!record || record.draft.kind !== 'manual' || delta === null) return ''
  return t('fantasy.goals.projected', { amount: formatHundredths(record.progressHundredths + delta), unit: record.draft.unit })
})
const status = ref('all')
const category = ref('all')
const search = ref('')
const statuses = computed(() => (['all', 'active', 'met'] as const).map(value => ({ value, label: t(`fantasy.goals.${value}`) })))
const categories = computed(() => [{ value: 'all', label: t('fantasy.goals.types') }, ...goalModes()])
const labels = computed(() => {
  const roster = characters.value.map(p => p.draft)
  return new Map(roster.map(draft => [draft.id, profileLabel(draft, roster)]))
})
const entries = computed(() => records.value.map(record => goalProgress(record, characters.value)))
const activeGoal = computed(() => entries.value.find(entry => entry.record.draft.id === selected.value))
const historyRoles = computed(() => {
  const roster = new Map(characters.value.map(({ draft }) => [draft.id, draft]))
  return current.value?.draft.memberIds.flatMap(id => roster.get(id) ?? []) ?? []
})
const visible = computed(() => {
  const query = search.value.trim().toLowerCase()
  return entries.value.filter(entry => {
    if (status.value !== 'all' && entry.completed !== (status.value === 'met')) return false
    if (category.value !== 'all' && category.value !== entry.category) return false
    const { draft } = entry.record
    if (!query) return true
    const fields = draft.kind === 'combo' ? draft.items.map(item => item.metric?.name) : draft.kind === 'character' ? [draft.metric?.name] : []
    return [draft.name, ...fields, ...draft.memberIds.map(id => labels.value.get(id))].some(name => name?.toLowerCase().includes(query))
  })
})

async function refresh() {
  if (!props.store || !props.characterStore || loading.value || working.value) return
  loading.value = true
  loadError.value = ''
  try {
    const [saved, profiles] = await Promise.all([props.store.list(), props.characterStore.list()])
    records.value = saved
    characters.value = profiles
  } catch {
    loadError.value = t('fantasy.goals.readError')
  } finally {
    loading.value = false
  }
}

function openAdjustment(id: string) {
  selected.value = id
  error.value = ''
  adjustment.value = { id: crypto.randomUUID(), delta: '', note: '', occurredOn: today() }
  adjustmentOpen.value = true
}

function openRemoval(id: string, adjustmentId = '') {
  error.value = ''
  selected.value = id
  removingAdjustmentId.value = adjustmentId
  removing.value = true
}

function replace(record: GoalRecord) {
  records.value = records.value.map(value => value.draft.id === record.draft.id ? record : value)
}

async function write(action: (store: GoalStore) => Promise<void>) {
  if (!props.store || working.value || loading.value || loadError.value) return
  error.value = ''
  working.value = true
  try {
    await action(props.store)
  } catch (cause) {
    error.value = t(cause === 'limit-reached' ? 'fantasy.goals.limit' : cause === 'invalid-input' ? 'fantasy.goals.invalid'
      : cause === 'revision-conflict' ? (growthOpen.value ? 'fantasy.goals.growthConflict' : 'fantasy.goals.conflict') : 'fantasy.goals.retry')
  } finally {
    working.value = false
    await nextTick()
    if (document.activeElement === document.body) {
      const selector = historyOpen.value ? '.history-dialog .zj-dialog-close' : '.new-goal'
      page.value?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true })
    }
  }
}

function create(draft: GoalDraft) {
  void write(async store => {
    const saved = await store.create(draft)
    records.value = [saved, ...records.value.filter(row => row.draft.id !== saved.draft.id)]
    creating.value = false
    if (!visible.value.some(entry => entry.record.draft.id === saved.draft.id)) {
      category.value = status.value = 'all'
      search.value = ''
    }
    messages.success(t('fantasy.goals.created'))
  })
}

function updateGrowth(updates: GoalGrowthUpdate[]) {
  void write(async store => {
    const saved = await store.updateProgress(selected.value, updates)
    const profiles = new Map(saved.map(p => [p.draft.id, p]))
    growthOpen.value = false
    characters.value = characters.value.map(p => profiles.get(p.draft.id) ?? p)
    messages.success(t('fantasy.goals.updated', { count: saved.length }))
  })
}

function recordAdjustment() {
  const { delta, id, note, occurredOn } = adjustment.value
  const deltaHundredths = parseHundredths(delta)
  if (deltaHundredths === null || !occurredOn) {
    error.value = t('fantasy.goals.badDelta')
    return
  }
  void write(async store => {
    replace(await store.adjust(selected.value, { id, deltaHundredths, note: note.trim(), occurredOn }))
    adjustmentOpen.value = false
    messages.success(t('fantasy.goals.recorded'))
  })
}

function remove() {
  void write(async store => {
    const id = selected.value
    if (removingAdjustmentId.value) replace(await store.removeAdjustment(id, removingAdjustmentId.value))
    else {
      await store.remove(id)
      records.value = records.value.filter(({ draft }) => draft.id !== id)
    }
    removing.value = false
    messages.success(t('fantasy.goals.deleted'))
  })
}

onMounted(refresh)
</script>

<template>
  <div ref="page" class="goals-page">
    <MessageHost :queue="messages" />
    <PageHeading :title="title">
      <template v-if="store && characterStore" #actions>
        <IconButton v-tooltip="t('fantasy.goals.refresh')" :label="t('fantasy.goals.refresh')" :icon="RefreshIcon" variant="secondary" :loading="loading" @click="refresh" />
        <Button class="new-goal" variant="primary" :disabled="loading || !!loadError" aria-haspopup="dialog" @click="error = ''; creating = true">
          <template #icon><PlusIcon class="zj-icon" /></template>{{ t('fantasy.goals.create') }}
        </Button>
      </template>
    </PageHeading>
    <SurfacePanel v-if="!store || !characterStore" variant="quiet" class="empty">{{ t('fantasy.goals.desktop') }}</SurfacePanel>
    <template v-else>
      <div class="filters">
        <SegmentedControl v-model="status" :label="t('fantasy.goals.status')" :options="statuses" />
        <SelectField v-model="category" :label="t('fantasy.goals.type')" :options="categories" truncate />
        <SearchField v-model="search" :label="t('fantasy.goals.search')" :placeholder="t('fantasy.goals.search')" />
      </div>
      <span v-if="loadError" role="alert">{{ loadError }}</span>
      <SurfacePanel v-if="!loading && !loadError && !visible.length" variant="quiet" class="empty">{{ t(records.length ? 'fantasy.goals.noMatch' : 'fantasy.goals.empty') }}</SurfacePanel>
      <div class="goal-list" :aria-busy="loading">
        <GoalCard v-for="entry in visible" :key="entry.record.draft.id" :entry="entry" :labels="labels" :disabled="loading || !!loadError"
          @update="selected = entry.record.draft.id; error = ''; growthOpen = true"
          @history="selected = entry.record.draft.id; historyOpen = true" @adjust="openAdjustment(entry.record.draft.id)" @remove="openRemoval(entry.record.draft.id)" />
      </div>
      <GoalEditor v-if="creating" v-model:open="creating" :characters="characters" :labels="labels" :error="error" :working="working" @save="create" />
      <Dialog v-model:open="adjustmentOpen" :title="t('fantasy.goals.record')" :description="current?.draft.name" :dismissible="!working">
        <form class="log-form" @submit.prevent="recordAdjustment">
          <TextField v-model="adjustment.delta" :label="t('fantasy.goals.delta')" inputmode="decimal" maxlength="14" :disabled="working" required autofocus />
          <DateTimeField v-model="adjustment.occurredOn" :label="t('fantasy.goals.day')" :picker-locale="activeLocale" :disabled="working" required />
          <TextField v-model="adjustment.note" :label="t('fantasy.goals.note')" maxlength="250" :disabled="working" />
          <span v-if="error" role="alert">{{ error }}</span>
          <div class="actions"><small>{{ projected }}</small><Button type="submit" variant="primary" :loading="working">{{ t('fantasy.goals.saveDelta') }}</Button></div>
        </form>
      </Dialog>
      <GoalGrowth v-if="growthOpen && activeGoal" v-model:open="growthOpen" :entry="activeGoal" :characters="characters" :labels="labels" :working="working" :error="error" @save="updateGrowth" />
      <Dialog v-if="current?.draft.kind === 'manual'" v-model:open="historyOpen" class="history-dialog" :title="t('fantasy.goals.history')" :description="current?.draft.name">
        <GoalHistory v-if="historyOpen && current" :record="current" @remove="openRemoval(selected, $event)" />
      </Dialog>
      <Dialog v-else v-model:open="historyOpen" class="history-dialog" :title="t('fantasy.roster.history')" :description="current?.draft.name" size="lg">
        <CharacterHistory v-if="historyOpen && historyRoles.length" :initial="historyRoles[0].id" :roles="historyRoles" :store="characterStore" />
      </Dialog>
      <ConfirmDialog v-model:open="removing" :title="t(removingAdjustmentId ? 'fantasy.goals.deleteLog' : 'fantasy.goals.remove')"
        :description="t(removingAdjustmentId ? 'fantasy.goals.removeHint' : 'fantasy.goals.deleteHint', { name: current?.draft.name ?? '' })"
        :confirm-label="t('fantasy.goals.confirm')" :cancel-label="t('common.cancel')" :error="error" :busy="working" @confirm="remove" />
    </template>
  </div>
</template>

<style scoped>
.goals-page, .goal-list, .log-form { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; }
.goals-page { container: goals / inline-size; }
.goal-list { grid-template-columns: repeat(auto-fill, minmax(min(100%, 365px), 1fr)); align-items: start; }
.filters, .actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.filters { margin-bottom: 4px; }
.filters :deep(.segmented-control) { margin-inline-end: auto; }
.filters :deep(.zj-field) { width: 156px; }
.filters :deep(.zj-field-label) { position: absolute; clip-path: inset(50%); width: 1px; height: 1px; overflow: hidden; }
.filters :deep(.search-field) { width: min(100%, 220px); }
.empty { padding: 22px; font-size: var(--zj-text-body, 14px); color: var(--zj-muted); }
.actions { justify-content: space-between; }
.history-dialog :deep(.zj-dialog-frame) { max-block-size: min(740px, calc(100dvh - 34px)); }
.log-form { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.log-form > :nth-child(n+3) { grid-column: 1 / -1; }
[role=alert] { color: var(--zj-status-danger-ink); font-size: var(--zj-text-control, 13px); }
@container goals (max-width: 680px) {
  .filters :deep(.segmented-control) { flex-basis: 100%; }
  .filters :deep(.segment-option) { flex: 1; }
  .filters :deep(.search-field) { flex: 1 1 145px; }
}
</style>
