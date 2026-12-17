<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'

import { characterMetricGroups, type CharacterDraft, type CharacterProfile, type CharacterStore } from '../../../contracts/characters'
import { formatDateTime, t } from '../../../localization'
import { Button, Disclosure, SelectField } from '../../../ui'
import { assetText, compareProfiles } from './growth-history'
import { profileLabel } from './roster'

const props = defineProps<{ roles: CharacterDraft[]; initial: string; store: CharacterStore }>()
const role = ref(props.initial)
const options = computed(() => props.roles.map(r => ({ value: r.id, label: profileLabel(r, props.roles) })))
const versions = shallowRef<CharacterProfile[]>([])
const loading = ref(false)
const failed = ref(false)
const retry = ref(0)
const from = ref('')
const to = ref('')
const choices = computed(() => versions.value.map(v => ({ value: String(v.revision), label: `v${v.revision} · ${formatDateTime(v.savedAt)}` })))
const changes = computed(() => {
  const first = versions.value.find(v => v.revision === Number(from.value))
  const last = versions.value.find(v => v.revision === Number(to.value))
  return first && last ? compareProfiles(first.draft, last.draft) : []
})
const groups = ['equipment', 'pets'] as const

watch([role, retry], async ([id], _, onCleanup) => {
  let active = true
  onCleanup(() => { active = false })
  failed.value = false
  loading.value = true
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
      <div v-if="changes.length" class="changes">
        <div v-for="row in changes" :key="row.label" class="change">
          <span>{{ row.label }}</span>
          <span>{{ row.before === '' ? '—' : row.before ?? '—' }}</span><span aria-hidden="true">→</span>
          <span>{{ row.after === '' ? '—' : row.after ?? '—' }} <small v-if="row.delta != null">{{ row.delta > 0 ? '+' : '' }}{{ row.delta }}</small></span>
        </div>
      </div>
      <span v-else>{{ t(versions.length === 1 ? 'fantasy.growth.first' : 'fantasy.growth.same') }}</span>
      <div class="snapshots">
        <Disclosure v-for="{ revision, savedAt, draft } in versions" :key="revision" :summary="t('fantasy.growth.version', { revision, date: formatDateTime(savedAt) })">
          <p>{{ summary(draft) }}</p>
          <div v-for="metric in draft.metrics" :key="`${metric.group}:${metric.name}`">{{ characterMetricGroups.find(g => g.value === metric.group)?.label }} · {{ metric.name }} · {{ metric.value }}</div>
          <template v-for="group in groups" :key="group">
            <div v-for="(item, i) in draft[group]" :key="i">{{ t(`fantasy.roster.${group}`) }} · {{ assetText(item) }}</div>
          </template>
        </Disclosure>
      </div>
    </template>
  </div>
</template>

<style scoped>
.growth, .snapshots, .changes { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; font-size: var(--zj-text-control, 13px); overflow-wrap: anywhere; }
.growth { gap: 16px; container: growth / inline-size; }
.selectors { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.change { display: grid; grid-template-columns: minmax(0, .9fr) minmax(0, 1fr) auto minmax(0, 1fr); align-items: center; gap: 12px; padding: 9px 12px; background: var(--zj-panel-quiet-background); border-radius: var(--zj-radius); white-space: pre-wrap; font-variant-numeric: tabular-nums; }
.change span:first-child, .change span:nth-child(3) { color: var(--zj-muted); }
.change span:nth-child(2) { text-align: end; }
small { display: inline-block; background: var(--zj-row-hover); border-radius: 5px; padding: 1px 5px; font-size: var(--zj-text-caption, 12px); }
.snapshots { border-block-start: 1px solid var(--zj-border); padding-block-start: 10px; }
.snapshots p { margin: 0 0 5px; }
.snapshots div { white-space: pre-wrap; }
@container growth (max-width: 620px) {
  .selectors { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .selectors > :first-child { grid-column: 1 / -1; }
  .change { gap: 6px; }
}
</style>
