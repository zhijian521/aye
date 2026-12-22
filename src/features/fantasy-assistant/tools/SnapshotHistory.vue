<script setup lang="ts">
import { ref, watch } from 'vue'
import type { DesktopAssistantBackup } from '../../../contracts/assistant-backup'
import type { EarningsStore } from '../../../contracts/earnings'
import { activeLocale, t } from '../../../localization'
import { Button, Dialog, SectionHeader, SurfacePanel, Switch } from '../../../ui'
import { preference, savePreference } from '../preferences'
import { dailyFailed, dailySnapshots, downloadSnapshot, generation, snapshotList } from './snapshots'

const props = defineProps<{ desktop?: DesktopAssistantBackup; ledger?: EarningsStore }>()
const open = ref(false)
const enabled = ref(preference('snapshots'))
const failed = ref(false)
const rows = ref<Awaited<ReturnType<typeof snapshotList>>>([])
let request = 0
async function toggle(on: boolean) {
  failed.value = !savePreference('snapshots', on)
  if (failed.value) return
  enabled.value = on
  if (on && props.desktop && props.ledger) await dailySnapshots(props.desktop, props.ledger)
}
async function load() {
  const id = ++request
  failed.value = false
  try {
    const data = await snapshotList()
    if (id === request) rows.value = data
  } catch { if (id === request) failed.value = true }
}
watch([open, generation], () => { if (open.value) void load() })
async function download(key: string) {
  try { await downloadSnapshot(key) } catch { failed.value = true }
}
</script>
<template>
  <SurfacePanel as="section" class="fantasy-panel" :aria-label="t('fantasy.snap.title')">
    <SectionHeader :title="t('fantasy.snap.title')" :description="t('fantasy.snap.policy')">
      <template #actions><Button size="sm" @click="open = true">{{ t('fantasy.snap.list') }}</Button></template>
    </SectionHeader>
    <Switch v-if="desktop && ledger" class="auto" :model-value="enabled" :label="t('fantasy.snap.auto')" :description="t('fantasy.snap.schedule')"
      @update:model-value="toggle" @change="($event.target as HTMLInputElement).checked = enabled" />
    <p v-if="failed || (enabled && dailyFailed)" role="alert">{{ t('fantasy.snap.error') }}
      <Button v-if="enabled" size="sm" @click="toggle(true)">{{ t('common.retry') }}</Button></p>
    <Dialog v-model:open="open" :title="t('fantasy.snap.list')" :description="t('fantasy.snap.use')" size="lg">
      <p v-if="failed" role="alert">{{ t('fantasy.snap.error') }}</p>
      <p v-else-if="!rows.length">{{ t('fantasy.snap.empty') }}</p>
      <div v-for="row in rows" :key="row.key" class="snapshot">
        <span>{{ row.date.toLocaleString(activeLocale) }}</span>
        <span>{{ t(row.scope === 'earnings' ? 'nav.earnings' : row.scope === 'market' ? 'nav.prices' : 'fantasy.backup.title') }}</span>
        <small>{{ t(row.daily ? 'fantasy.snap.daily' : 'fantasy.snap.before') }}</small>
        <Button size="sm" @click="download(row.key)">{{ t('fantasy.snap.download') }}</Button>
      </div>
    </Dialog>
  </SurfacePanel>
</template>
<style scoped>
.auto { margin-top: 14px; }
.snapshot { display: grid; align-items: center; grid-template-columns: 2fr 1fr 1fr auto; gap: 8px; border-bottom: 1px solid var(--zj-border); padding-block: 8px; }
small { color: var(--zj-muted); }
</style>
