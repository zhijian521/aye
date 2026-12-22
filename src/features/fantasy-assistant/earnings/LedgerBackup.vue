<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'

import type { EarningsStore } from '../../../contracts/earnings'
import { Button, Dialog, FileField, InlineNotice, SectionHeader, SurfacePanel } from '../../../ui'
import { DownloadIcon, UploadIcon } from '../../../ui/icons'
import { saveSnapshot } from '../tools/snapshots'
import { downloadJson } from '../tools/assistant-backup'
import { t } from '../../../localization'
import { ledgerErrorMessage, today } from './earnings-ledger'
import { useLedgerWrites } from './ledger-writes'

const emit = defineEmits<{ restored: [] }>()
const props = defineProps<{ store: EarningsStore }>()
const open = ref(false)
const id = useId()
const writes = useLedgerWrites(props.store)
const file = ref<File | null>(null)
const confirmed = ref(false)
const prepared = ref('')
const preview = ref('')
const exporting = ref(false)
const feedback = ref('')
const error = ref('')
const maxBackupBytes = 16 * 1024 * 1024
const canRestore = computed(() => !writes.removing.value && ![writes.manual, writes.quick, writes.cards, writes.correction].some(({ busy, pending }) => busy.value || pending.value))
const restoring = writes.restoring
const busy = computed(() => exporting.value || restoring.value)

watch(open, (value) => {
  if (value) return
  void selectFile(null)
})

async function selectFile(selected: File | null) {
  file.value = selected
  prepared.value = ''
  preview.value = ''
  confirmed.value = false
  error.value = ''
  feedback.value = ''
  if (!selected) return
  if (selected.size > maxBackupBytes) {
    error.value = ledgerErrorMessage('backup-too-large')
    return
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await selected.arrayBuffer())
    const backup = JSON.parse(text)
    const timed = backup.version === 4
    const roleLinks = timed && backup.roleLinks === undefined ? [] : backup.roleLinks
    if (backup.format !== 'aye-earnings' || (!timed && backup.version !== 3)
      || !Array.isArray(backup.pointCards?.sessions) || !Array.isArray(roleLinks)) {
      throw new Error('invalid-backup')
    }
    const active = backup.pointCards.sessions.filter((s: { seconds: number | null; automatic?: boolean }) => s.seconds === null && !s.automatic).length
    const cards = await props.store.listPointCards(today().slice(0, 7)).catch(() => undefined)
    const ids = new Set(cards?.profiles?.map(p => p.id))
    const missing = roleLinks.filter((link: { characterId: string }) => !ids.has(link.characterId)).length
    const summary = t('fantasy.link.preview', { active, count: roleLinks.length, missing: cards?.profiles ? missing : '—' })
    if (file.value !== selected) return
    preview.value = timed ? summary + ' ' + t('fantasy.ledger.restoreTiming') : summary
    prepared.value = text
  } catch {
    if (file.value === selected) error.value = ledgerErrorMessage('invalid-backup')
  }
}

async function exportBackup() {
  if (busy.value) return
  exporting.value = true
  error.value = ''
  feedback.value = ''
  try {
    const text = await props.store.exportBackup()
    downloadJson('aye-earnings', text)
    feedback.value = t('fantasy.ledger.exported')
  } catch (cause) {
    error.value = ledgerErrorMessage(cause) || t('fantasy.ledger.exportError')
  } finally {
    exporting.value = false
  }
}

async function restoreBackup() {
  if (!prepared.value || !confirmed.value || busy.value || !canRestore.value) return
  restoring.value = true
  error.value = ''
  feedback.value = ''
  try {
    await saveSnapshot('earnings', await props.store.exportBackup())
    await props.store.restoreBackup(prepared.value)
    writes.draft.value = undefined
    emit('restored')
    void selectFile(null)
    feedback.value = t('fantasy.ledger.restored')
  } catch (cause) {
    error.value = ledgerErrorMessage(cause) || t('fantasy.ledger.restoreError')
  } finally {
    restoring.value = false
  }
}
</script>

<template>
  <SurfacePanel as="section" variant="raised" class="ledger-backup fantasy-panel" :aria-labelledby="id">
    <SectionHeader :heading-id="id" :title="t('nav.earnings')" :description="t('fantasy.ledger.exportHint')">
      <template #actions>
        <Button size="sm" :loading="exporting" :disabled="restoring" @click="exportBackup">
          <template #icon><DownloadIcon class="zj-icon" aria-hidden="true" /></template>{{ t('fantasy.ledger.export') }}
        </Button>
        <Button size="sm" variant="ghost" :disabled="busy" aria-haspopup="dialog" @click="selectFile(null); open = true">
          <template #icon><UploadIcon class="zj-icon" aria-hidden="true" /></template>{{ t('fantasy.ledger.backupTitle') }}
        </Button>
      </template>
    </SectionHeader>
    <InlineNotice v-if="!open && error" tone="danger" role="alert">{{ error }}</InlineNotice>
    <InlineNotice v-if="!open && feedback" tone="success" role="status">{{ feedback }}</InlineNotice>
  </SurfacePanel>
  <Dialog :close-label="t('common.closeDialog')" v-model:open="open" :title="t('fantasy.ledger.backupTitle')" :dismissible="!busy">
    <form class="ledger-restore" @submit.prevent="restoreBackup">
      <p>{{ t('fantasy.ledger.restoreHint') }}</p>
      <p v-if="!canRestore">{{ t('fantasy.ledger.resolvePending') }}</p>
      <FileField :model-value="file" :label="t('fantasy.ledger.backupFile')" accept=".json,application/json"
        :choose-label="t('common.chooseFile')" :empty-label="t('common.noFile')" :clear-label="t('common.clear')"
        :clear-aria-label="t('common.clearField', { label: t('fantasy.ledger.backupFile') })" :disabled="busy || !canRestore" @update:model-value="selectFile" />
      <p v-if="preview" role="status">{{ preview }}</p>
      <label>
        <input v-model="confirmed" type="checkbox" :disabled="!prepared || busy || !canRestore" />
        {{ t('fantasy.ledger.confirmRestore') }}
      </label>
      <div class="restore-action">
        <Button type="submit" variant="primary" :loading="restoring" :disabled="!confirmed || !canRestore || exporting">{{ t('fantasy.ledger.restoreFile') }}</Button>
      </div>
    </form>
    <InlineNotice v-if="error" tone="danger" role="alert">{{ error }}</InlineNotice>
    <InlineNotice v-if="feedback" tone="success" role="status">{{ feedback }}</InlineNotice>
  </Dialog>
</template>

<style scoped>
.ledger-backup, .ledger-restore { display: grid; gap: var(--zj-space-md); }
.ledger-backup { --zj-section-heading-size: var(--zj-text-section); }
.ledger-restore p { margin: 0; color: var(--zj-ui-muted); font-size: var(--zj-text-control); }
.ledger-restore label { display: flex; gap: var(--zj-space-sm); align-items: center; }
.restore-action { justify-self: end; }
</style>
