<script setup lang="ts">
import { computed, ref, useId } from 'vue'

import type { DesktopAssistantBackup } from '../../../contracts/assistant-backup'
import { t, type MessageKey } from '../../../localization'
import { Button, Dialog, FileField, InlineNotice, SectionHeader, SurfacePanel } from '../../../ui'
import { DownloadIcon, UploadIcon } from '../../../ui/icons'
import { saveSnapshot } from './snapshots'
import type { Alarms } from './alarms'
import { assistantSnapshot, downloadAssistantBackup, downloadMarketBackup, readAssistantBackup, readMarketBackup, restoreAssistantBackup } from './assistant-backup'

const { alarms, desktopBackup, market } = defineProps<{ alarms: Alarms; desktopBackup?: DesktopAssistantBackup; market?: boolean }>()
const emit = defineEmits<{ imported: [] }>()
const id = useId()
const open = ref(false)
const file = ref<File | null>(null)
const prepared = ref<Awaited<ReturnType<typeof readAssistantBackup>>>()
const prices = ref<Awaited<ReturnType<typeof readMarketBackup>>>()
const counts = computed(() => {
  const data = prepared.value?.desktop as Record<string, unknown> | undefined
  if (!data) return ''
  const count = (key: string) => Array.isArray(data[key]) ? data[key].length : 0
  return t('fantasy.snap.counts', { roles: count('profiles'), goals: count('goals'), trades: count('entries'), stock: count('stock') })
})
const ready = computed(() => market ? !!prices.value : !!prepared.value)
const importLabel = computed(() => t(market ? 'fantasy.backup.marketImport' : 'fantasy.backup.import'))
const fileLabel = computed(() => t(market ? 'fantasy.backup.marketFile' : 'fantasy.backup.file'))
const operation = ref<'export' | 'read' | 'import'>()
const feedback = ref<{ tone: 'danger' | 'success'; key: MessageKey }>()
const importError = ref<MessageKey>()

function errorKey(cause: unknown, fallback: MessageKey): MessageKey {
  switch (cause instanceof Error ? cause.message : cause) {
    case 'invalid-backup': return market ? 'fantasy.backup.marketInvalid' : 'fantasy.backup.invalid'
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
    if (market) {
      if (!desktopBackup) throw new Error('desktop-required')
      await downloadMarketBackup(desktopBackup)
    } else await downloadAssistantBackup(desktopBackup)
    feedback.value = { tone: 'success', key: 'fantasy.backup.exported' }
  } catch (cause) {
    feedback.value = { tone: 'danger', key: errorKey(cause, 'fantasy.backup.exportFailed') }
  } finally { operation.value = undefined }
}

function openImport() {
  file.value = null
  prepared.value = undefined
  prices.value = undefined
  importError.value = undefined
  feedback.value = undefined
  open.value = true
}

async function selectFile(next: File | null) {
  file.value = next
  prepared.value = undefined
  prices.value = undefined
  importError.value = undefined
  if (!next) return
  operation.value = 'read'
  try {
    if (market) prices.value = await readMarketBackup(next)
    else prepared.value = await readAssistantBackup(next, !!desktopBackup)
  } catch (cause) {
    importError.value = errorKey(cause, market ? 'fantasy.backup.marketInvalid' : 'fantasy.backup.invalid')
  } finally { operation.value = undefined }
}

async function restore() {
  if (!ready.value || operation.value) return
  operation.value = 'import'
  importError.value = undefined
  try {
    if (market) {
      if (!desktopBackup || !prices.value) return
      await saveSnapshot('market', await desktopBackup.exportBackup('market'))
      await desktopBackup.restoreBackup(prices.value.text, 'market')
    } else if (prepared.value) {
      await saveSnapshot('assistant', await assistantSnapshot(desktopBackup))
      await restoreAssistantBackup(prepared.value, alarms, desktopBackup)
    }
    open.value = false
    if (!market) emit('imported')
    feedback.value = { tone: 'success', key: market ? 'fantasy.backup.marketImported' : 'fantasy.backup.imported' }
  } catch (cause) {
    importError.value = errorKey(cause, 'fantasy.backup.importFailed')
  } finally { operation.value = undefined }
}
</script>

<template>
  <SurfacePanel as="section" variant="raised" class="backup-panel fantasy-panel" :aria-labelledby="id">
    <SectionHeader :heading-id="id" :title="t(market ? 'nav.prices' : 'fantasy.backup.title')"
      :description="t(market ? 'fantasy.backup.marketScope' : desktopBackup ? 'fantasy.backup.desktopScope' : 'fantasy.backup.webScope')">
      <template #actions>
        <Button size="sm" :disabled="!!operation && operation !== 'export'" :loading="operation === 'export'" @click="download">
          <template #icon><DownloadIcon class="zj-icon" aria-hidden="true" /></template>{{ t(market ? 'fantasy.backup.marketExport' : 'fantasy.backup.export') }}
        </Button>
        <Button size="sm" variant="ghost" :disabled="!!operation" aria-haspopup="dialog" @click="openImport">
          <template #icon><UploadIcon class="zj-icon" aria-hidden="true" /></template>{{ importLabel }}
        </Button>
      </template>
    </SectionHeader>
    <InlineNotice v-if="feedback" :tone="feedback.tone" role="status">{{ t(feedback.key) }}</InlineNotice>
  </SurfacePanel>

  <Dialog v-model:open="open" :title="importLabel" :description="t(market ? 'fantasy.backup.marketChoose' : 'fantasy.backup.choose')"
    :close-label="t('common.closeDialog')" :dismissible="!operation">
    <div class="backup-form">
      <FileField :model-value="file" :label="fileLabel" accept=".json,application/json"
        :choose-label="t('common.chooseFile')" :empty-label="t('common.noFile')" :clear-label="t('common.clear')"
        :clear-aria-label="t('common.clearField', { label: fileLabel })"
        :disabled="!!operation" @update:model-value="selectFile" />
      <InlineNotice v-if="importError" tone="danger" role="alert">{{ t(importError) }}</InlineNotice>
      <InlineNotice v-else-if="prices" tone="warning" role="status">
        {{ t('fantasy.backup.replaceMarket', { prices: prices.prices, items: prices.items }) }}
      </InlineNotice>
      <InlineNotice v-else-if="prepared" tone="warning" role="status">
        {{ t(prepared.desktop ? 'fantasy.backup.replaceDesktop' : 'fantasy.backup.replaceLocal') }} {{ counts }}
      </InlineNotice>
    </div>
    <template #footer>
      <Button :disabled="!!operation" @click="open = false">{{ t('common.cancel') }}</Button>
      <Button variant="primary" :disabled="!ready || operation === 'read'" :loading="operation === 'import'" @click="restore">
        {{ t('fantasy.backup.confirm') }}
      </Button>
    </template>
  </Dialog>
</template>

<style scoped>
.backup-panel, .backup-form { display: grid; gap: var(--zj-space-md); }
.backup-panel { --zj-section-heading-size: var(--zj-text-section); }
</style>
