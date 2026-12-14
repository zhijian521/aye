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
const canRestore = computed(() => ![writes.manual, writes.quick, writes.cards, writes.correction].some(({ busy, pending }) => busy.value || pending.value))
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
    if (backup.format !== 'aye-earnings' || ![1, 2, 3].includes(backup.version)
      || !Array.isArray(backup.pointCards?.sessions) || (backup.version === 3 && !Array.isArray(backup.roleLinks))) {
      throw new Error('invalid-backup')
    }
    const active = backup.pointCards.sessions.filter((s: { seconds: number | null }) => s.seconds === null).length
    let summary = t('fantasy.link.legacyPreview', { active })
    if (backup.version === 3) {
      const cards = await props.store.listPointCards(today().slice(0, 7)).catch(() => undefined)
      const ids = new Set(cards?.profiles?.map(p => p.id))
      const missing = backup.roleLinks.filter((link: { characterId: string }) => !ids.has(link.characterId)).length
      summary = t('fantasy.link.preview', { active, count: backup.roleLinks.length, missing: cards?.profiles ? missing : '—' })
    }
    if (file.value !== selected) return
    preview.value = summary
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
    feedback.value = '备份文件已交给下载，请确认文件已保存。'
  } catch (cause) {
    error.value = ledgerErrorMessage(cause) || '无法导出备份，请重试。'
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
    feedback.value = '已恢复备份，本机账本已刷新。'
  } catch (cause) {
    error.value = ledgerErrorMessage(cause) || '未能确认恢复结果。请重新打开账本核对后再操作。'
  } finally {
    restoring.value = false
  }
}
</script>

<template>
  <Dialog v-model:open="open" title="账本备份与恢复" :dismissible="!busy">
    <p class="earnings-feedback">备份包含所有收支、物品单价、角色和点卡记录。请把文件保存在可信的位置。</p>
    <div class="earnings-actions">
      <Button :loading="exporting" :disabled="restoring" @click="exportBackup">导出 Aye 备份</Button>
    </div>
    <form class="earnings-form" @submit.prevent="restoreBackup">
      <p class="earnings-feedback">恢复会替换当前账本，不会合并。建议先导出当前账本，只接受 Aye 的备份文件。</p>
      <p v-if="!canRestore" class="earnings-feedback">请先处理未确认的记账、速记或点卡操作。</p>
      <FileField :model-value="file" label="Aye 备份文件" accept=".json,application/json" :disabled="busy || !canRestore" @update:model-value="selectFile" />
      <p v-if="preview" class="earnings-feedback" role="status">{{ preview }}</p>
      <label class="earnings-feedback">
        <input v-model="confirmed" type="checkbox" :disabled="!prepared || busy || !canRestore" />
        我确认用此文件替换本机账本
      </label>
      <div class="earnings-actions">
        <Button type="submit" variant="primary" :loading="restoring" :disabled="!confirmed || !canRestore || exporting">恢复备份</Button>
      </div>
    </form>
    <p v-if="error" role="alert" class="earnings-feedback">{{ error }}</p>
    <p v-if="feedback" role="status" class="earnings-feedback">{{ feedback }}</p>
  </Dialog>
</template>
