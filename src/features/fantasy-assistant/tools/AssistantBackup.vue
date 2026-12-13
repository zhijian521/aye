<script setup lang="ts">
import { ref, useId } from 'vue'

import type { DesktopAssistantBackup } from '../../../contracts/assistant-backup'
import { t, type MessageKey } from '../../../localization'
import { Button, Dialog, FileField, InlineNotice, SectionHeader, SurfacePanel } from '../../../ui'
import { DownloadIcon, UploadIcon } from '../../../ui/icons'
import type { Alarms } from './alarms'
import { downloadAssistantBackup, readAssistantBackup, restoreAssistantBackup } from './assistant-backup'

const { alarms, desktopBackup } = defineProps<{ alarms: Alarms; desktopBackup?: DesktopAssistantBackup }>()
const emit = defineEmits<{ imported: [] }>()
const id = useId()
const open = ref(false)
const file = ref<File | null>(null)
const prepared = ref<Awaited<ReturnType<typeof readAssistantBackup>>>()
const operation = ref<'export' | 'read' | 'import'>()
const feedback = ref<{ tone: 'danger' | 'success'; key: MessageKey }>()
const importError = ref<MessageKey>()

function errorKey(cause: unknown, fallback: MessageKey): MessageKey {
  switch (cause instanceof Error ? cause.message : cause) {
    case 'invalid-backup': return 'fantasy.backup.invalid'
    case 'backup-too-large': return 'fantasy.backup.tooLarge'
    case 'desktop-required': return 'fantasy.backup.desktopRequired'
    case 'recovery-failed': return 'fantasy.backup.recoveryFailed'
    default: return fallback
  }
}

async function download() {
  if (operation.value) return
  operation.value = 'export'
  feedback.value = undefined
  try {
    await downloadAssistantBackup(desktopBackup)
    feedback.value = { tone: 'success', key: 'fantasy.backup.exported' }
  } catch (cause) {
    feedback.value = { tone: 'danger', key: errorKey(cause, 'fantasy.backup.exportFailed') }
  } finally { operation.value = undefined }
}

function openImport() {
  file.value = null
  prepared.value = undefined
  importError.value = undefined
  feedback.value = undefined
  open.value = true
}

async function selectFile(next: File | null) {
  file.value = next
  prepared.value = undefined
  importError.value = undefined
  if (!next) return
  operation.value = 'read'
  try { prepared.value = await readAssistantBackup(next, !!desktopBackup) }
  catch (cause) { importError.value = errorKey(cause, 'fantasy.backup.invalid') }
  finally { operation.value = undefined }
}

async function restore() {
  if (!prepared.value || operation.value) return
  operation.value = 'import'
  importError.value = undefined
  try {
    await restoreAssistantBackup(prepared.value, alarms, desktopBackup)
    open.value = false
    emit('imported')
    feedback.value = { tone: 'success', key: 'fantasy.backup.imported' }
  } catch (cause) {
    importError.value = errorKey(cause, 'fantasy.backup.importFailed')
  } finally { operation.value = undefined }
}
</script>

<template>
  <SurfacePanel as="section" variant="raised" class="backup-panel" :aria-labelledby="id">
    <SectionHeader :heading-id="id" :title="t('fantasy.backup.title')"
      :description="t(desktopBackup ? 'fantasy.backup.desktopScope' : 'fantasy.backup.webScope')">
      <template #actions>
        <Button size="sm" :disabled="!!operation && operation !== 'export'" :loading="operation === 'export'" @click="download">
          <template #icon><DownloadIcon class="zj-icon" aria-hidden="true" /></template>{{ t('fantasy.backup.export') }}
        </Button>
        <Button size="sm" variant="ghost" :disabled="!!operation" aria-haspopup="dialog" @click="openImport">
          <template #icon><UploadIcon class="zj-icon" aria-hidden="true" /></template>{{ t('fantasy.backup.import') }}
        </Button>
      </template>
    </SectionHeader>
    <InlineNotice v-if="feedback" :tone="feedback.tone" role="status">{{ t(feedback.key) }}</InlineNotice>
  </SurfacePanel>

  <Dialog v-model:open="open" :title="t('fantasy.backup.import')" :description="t('fantasy.backup.choose')"
    :close-label="t('common.closeDialog')" :dismissible="!operation">
    <div class="backup-form">
      <FileField :model-value="file" :label="t('fantasy.backup.file')" accept=".json,application/json"
        :choose-label="t('common.chooseFile')" :empty-label="t('common.noFile')" :clear-label="t('common.clear')"
        :clear-aria-label="t('common.clearField', { label: t('fantasy.backup.file') })"
        :disabled="!!operation" @update:model-value="selectFile" />
      <InlineNotice v-if="importError" tone="danger" role="alert">{{ t(importError) }}</InlineNotice>
      <InlineNotice v-else-if="prepared" tone="warning" role="status">
        {{ t(prepared.desktop ? 'fantasy.backup.replaceDesktop' : 'fantasy.backup.replaceLocal') }}
      </InlineNotice>
    </div>
    <template #footer>
      <Button :disabled="!!operation" @click="open = false">{{ t('common.cancel') }}</Button>
      <Button variant="primary" :disabled="!prepared || operation === 'read'" :loading="operation === 'import'" @click="restore">
        {{ t('fantasy.backup.confirm') }}
      </Button>
    </template>
  </Dialog>
</template>

<style scoped>
.backup-panel, .backup-form { display: grid; gap: var(--zj-space-md); }
.backup-panel { --zj-section-heading-size: var(--zj-text-section); }
</style>
