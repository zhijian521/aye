<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import type { EarningsStore } from '../../../contracts/earnings'
import { Button, Dialog, FileField } from '../../../ui'
import { t } from '../../../localization'
import { ledgerErrorMessage, today } from './earnings-ledger'
import { useLedgerWrites } from './ledger-writes'

const props = defineProps<{ store: EarningsStore }>()
const emit = defineEmits<{ restored: [] }>()
const open = defineModel<boolean>('open', { required: true })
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
    if (backup.format !== 'aye-earnings' || ![1, 2, 3, 4].includes(backup.version)
      || !Array.isArray(backup.pointCards?.sessions) || (backup.version === 3 && !Array.isArray(backup.roleLinks))) {
      throw new Error('invalid-backup')
    }
    const active = backup.pointCards.sessions.filter((s: { seconds: number | null; automatic?: boolean }) => s.seconds === null && !s.automatic).length
    let summary = t('fantasy.link.legacyPreview', { active })
    if (backup.version >= 3 && backup.roleLinks) {
      const cards = await props.store.listPointCards(today().slice(0, 7)).catch(() => undefined)
      const ids = new Set(cards?.profiles?.map(p => p.id))
      const missing = backup.roleLinks.filter((link: { characterId: string }) => !ids.has(link.characterId)).length
      summary = t('fantasy.link.preview', { active, count: backup.roleLinks.length, missing: cards?.profiles ? missing : '—' })
    }
    if (file.value !== selected) return
    preview.value = backup.version === 4 ? summary + ' ' + t('fantasy.ledger.restoreTiming') : summary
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
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `aye-earnings-${new Date().toISOString().slice(0, 10)}.json`
    link.click()
    // 先让 WebView 接收下载，再释放地址。
    setTimeout(() => URL.revokeObjectURL(url), 1000)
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
    await props.store.restoreBackup(prepared.value)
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
  <Dialog :close-label="t('common.closeDialog')" v-model:open="open" :title="t('fantasy.ledger.backupTitle')" :dismissible="!busy">
    <p class="earnings-feedback">{{ t('fantasy.ledger.exportHint') }}</p>
    <div class="earnings-actions">
      <Button :loading="exporting" :disabled="restoring" @click="exportBackup">{{ t('fantasy.ledger.export') }}</Button>
    </div>
    <form class="earnings-form" @submit.prevent="restoreBackup">
      <p class="earnings-feedback">{{ t('fantasy.ledger.restoreHint') }}</p>
      <p v-if="!canRestore" class="earnings-feedback">{{ t('fantasy.ledger.resolvePending') }}</p>
      <FileField :model-value="file" :label="t('fantasy.ledger.backupFile')" accept=".json,application/json" :disabled="busy || !canRestore" @update:model-value="selectFile" />
      <p v-if="preview" class="earnings-feedback" role="status">{{ preview }}</p>
      <label class="earnings-feedback">
        <input v-model="confirmed" type="checkbox" :disabled="!prepared || busy || !canRestore" />
        {{ t('fantasy.ledger.confirmRestore') }}
      </label>
      <div class="earnings-actions">
        <Button type="submit" variant="primary" :loading="restoring" :disabled="!confirmed || !canRestore || exporting">{{ t('fantasy.ledger.restoreFile') }}</Button>
      </div>
    </form>
    <p v-if="error" role="alert" class="earnings-feedback">{{ error }}</p>
    <p v-if="feedback" role="status" class="earnings-feedback">{{ feedback }}</p>
  </Dialog>
</template>
