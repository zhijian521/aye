<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'

import { characterMetricGroups, type CharacterDraft, type CharacterProfile, type CharacterStore } from '../../../contracts/characters'
import { formatDateTime, t } from '../../../localization'
import { Button, Disclosure, SelectField, StatusBadge, SurfacePanel } from '../../../ui'
import CharacterHistoryAsset from './CharacterHistoryAsset.vue'
import { compareProfiles } from './growth-history'
import { profileLabel } from './roster'

const props = defineProps<{ roles: CharacterDraft[]; initial: string; store: CharacterStore }>()
const role = ref(props.initial)
const options = computed(() => props.roles.map(r => ({ value: r.id, label: profileLabel(r, props.roles) })))
const versions = shallowRef<CharacterProfile[]>([])
const loading = ref(false)
const failed = ref(false)
const retry = ref(0)
const expanded = ref<Record<number, boolean>>({})
const from = ref('')
const to = ref('')
const choices = computed(() => versions.value.map(v => ({ value: String(v.revision), label: `v${v.revision} · ${formatDateTime(v.savedAt)}` })))
const changes = computed(() => {
  const first = versions.value.find(v => v.revision === Number(from.value))
  const last = versions.value.find(v => v.revision === Number(to.value))
  return first && last ? compareProfiles(first.draft, last.draft) : undefined
})
const sides = ['before', 'after'] as const
const groups = ['equipment', 'pets'] as const

watch([role, retry], async ([id], _, onCleanup) => {
  let active = true
  onCleanup(() => { active = false })
  failed.value = false
  loading.value = true
  expanded.value = {}
  versions.value = []
  try {
    const result = await props.store.history(id)
    if (!active) return
    versions.value = result
    from.value = String(result[1]?.revision ?? '')
    to.value = String(result[0]?.revision ?? '')
  } catch {
    if (active) failed.value = true
  } finally {
    if (active) loading.value = false
  }
}, { immediate: true })

function summary(draft: CharacterDraft) {
  return [draft.name, draft.server, draft.school, draft.guild, draft.gameId && `ID ${draft.gameId}`,
    draft.level == null ? t('fantasy.roster.noLevel') : t('fantasy.roster.levelValue', { level: draft.level })].filter(Boolean).join(' · ')
}
</script>

<template>
  <div class="growth">
    <div class="selectors">
      <SelectField v-model="role" :label="t('fantasy.growth.role')" :options="options" truncate autofocus />
      <template v-if="versions.length > 1">
        <SelectField v-model="from" :label="t('fantasy.growth.before')" :options="choices" truncate />
        <SelectField v-model="to" :label="t('fantasy.growth.after')" :options="choices" truncate />
      </template>
    </div>
    <span v-if="loading" role="status">{{ t('fantasy.link.loading') }}</span>
    <div v-else-if="failed" role="alert">{{ t('fantasy.growth.failed') }} <Button size="sm" @click="retry++">{{ t('common.retry') }}</Button></div>
    <span v-else-if="!versions.length">{{ t('fantasy.growth.empty') }}</span>
    <template v-else>
      <div v-if="changes && (changes.rows.length || changes.assets.length)" class="changes"
        :style="{ '--lines': 1 + changes.rows.length + changes.assets.length }">
        <SurfacePanel v-for="side in sides" :key="side" as="section" variant="glass" class="version" :class="side"
          :aria-label="t(side === 'before' ? 'fantasy.growth.previous' : 'fantasy.growth.updated')">
          <header>
            {{ t(side === 'before' ? 'fantasy.growth.previous' : 'fantasy.growth.updated') }}
            <StatusBadge :tone="side === 'after' ? 'success' : 'neutral'" dot>v{{ side === 'before' ? from : to }}</StatusBadge>
          </header>
          <div v-for="row in changes.rows" :key="row.label" class="change">
            <span>{{ row.label }}</span>
            <span class="reading">{{ row[side] === '' ? '—' : row[side] ?? '—' }}</span>
            <StatusBadge v-if="side === 'after' && row.delta != null" :tone="row.delta > 0 ? 'success' : 'warning'">
              {{ row.delta > 0 ? '+' : '' }}{{ row.delta }}
            </StatusBadge>
          </div>
          <div v-for="part in changes.assets" :key="part.group + part.label" class="asset-block">
            <h3>{{ part.label }}</h3>
            <CharacterHistoryAsset v-for="(item, i) in part[side]" :key="i" :group="part.group" :asset="item" />
            <span v-if="!part[side].length" class="empty">{{ t('fantasy.metrics.missing') }}</span>
          </div>
        </SurfacePanel>
      </div>
      <span v-else>{{ t(versions.length === 1 ? 'fantasy.growth.first' : 'fantasy.growth.same') }}</span>
      <div class="snapshots">
        <h3>{{ t('fantasy.growth.snapshots') }}</h3>
        <Disclosure v-for="{ revision, savedAt, draft } in versions" :key="revision" v-model:open="expanded[revision]"
          :summary="t('fantasy.growth.version', { revision, date: formatDateTime(savedAt) })">
          <SurfacePanel v-if="expanded[revision]" variant="raised" class="snapshot">
            <p>{{ summary(draft) }}</p>
            <div v-if="draft.metrics.length" class="snapshot-grid">
              <div v-for="metric in draft.metrics" :key="`${metric.group}:${metric.name}`" class="change">
                <span>{{ characterMetricGroups.find(g => g.value === metric.group)?.label }} · {{ metric.name }}</span>
                <span class="reading">{{ metric.value }}</span>
              </div>
            </div>
            <template v-for="group in groups" :key="group">
              <h3 v-if="draft[group].length">{{ t(`fantasy.roster.${group}`) }}</h3>
              <div v-if="draft[group].length" class="snapshot-grid">
                <CharacterHistoryAsset v-for="(item, i) in draft[group]" :key="i" :group="group" :asset="item" />
              </div>
            </template>
          </SurfacePanel>
        </Disclosure>
      </div>
    </template>
  </div>
</template>

<style scoped>
.growth, .snapshots, .snapshot { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; overflow-wrap: anywhere; }
.growth { gap: 16px; container: growth / inline-size; font-size: var(--zj-text-control, 13px); font-variant-numeric: tabular-nums; }
.selectors { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.changes, .snapshot-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 14px; }
.version { --zj-panel-padding: 14px; display: grid; grid-row: span var(--lines); grid-template-rows: subgrid; grid-template-columns: minmax(0, 1fr); }
.version, .snapshot { --zj-panel-radius: 14px; }
header, .change { display: flex; align-items: center; gap: 8px; }
header { justify-content: space-between; padding-block-end: 10px; font-size: var(--zj-text-section); }
.change, .asset-block { border-block-start: 1px solid var(--zj-border); padding-block: 9px; }
.change > :first-child, h3, .empty { color: var(--zj-muted); }
.reading { flex: none; max-inline-size: 50%; margin-inline-start: auto; text-align: end; font-size: var(--zj-text-body); }
.after .reading { color: var(--zj-status-success-ink); }
.change .status-badge { flex: none; max-width: 45%; justify-content: center; }
.asset-block { display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; gap: 10px; padding-block: 14px; }
.version > :last-child { padding-block-end: 0; }
.asset-block :deep(.history-asset + .history-asset) { border-block-start: 1px dashed var(--zj-border); padding-block-start: 10px; }
h3, p { margin: 0; font-size: inherit; font-weight: 400; }
.snapshots { gap: 4px; }
.snapshots > h3 { margin-block: 4px; }
.snapshot { margin-block: 6px 10px; }
.snapshot-grid { row-gap: 6px; }
.snapshot-grid > .history-asset { padding-block: 6px; }
@container growth (max-width: 620px) {
  .selectors { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .selectors > :first-child { grid-column: 1 / -1; }
  .version { --zj-panel-padding: 10px; }
}
@container growth (max-width: 560px) {
  .change { flex-wrap: wrap; gap: 4px; }
  .change > :first-child { flex-basis: 100%; }
}
@container growth (max-width: 470px) {
  .changes, .snapshot-grid { grid-template-columns: minmax(0, 1fr); row-gap: 10px; }
  .version { grid-row: auto; grid-template-rows: none; }
}
</style>
