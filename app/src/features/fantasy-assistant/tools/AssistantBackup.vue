<script setup lang="ts">
import { computed, ref, shallowRef, useId } from 'vue'

import type { EarningsStore } from '../../../contracts/earnings'
import { useLedgerWrites } from '../earnings/ledger-writes'
import type { DesktopAssistantBackup } from '../../../contracts/assistant-backup'
import { t, type MessageKey } from '../../../localization'
import { Button, ConfirmDialog, Dialog, FileField, InlineNotice, SectionHeader } from '../../../ui'
import { ArchiveIcon, ChartLineIcon, DownloadIcon, TrashIcon, UploadIcon } from '../../../ui/icons'
import { saveSnapshot } from './snapshots'
import type { Alarms } from './alarms'
import {
    assistantSnapshot,
    downloadAssistantBackup,
    downloadMarketBackup,
    prepareClear,
    readAssistantBackup,
    readMarketBackup,
    restoreAssistantBackup,
} from './assistant-backup'

const { alarms, desktopBackup, market, ledger } = defineProps<{
    alarms: Alarms
    desktopBackup?: DesktopAssistantBackup
    market?: boolean
    ledger?: EarningsStore
}>()
const emit = defineEmits<{ imported: [] }>()
const accountSpace = computed(
    () => desktopBackup?.spaceId && desktopBackup.spaceId !== 'guest' && !desktopBackup.spaceId.startsWith('copy-'),
)
const id = useId()
const open = ref(false)
const file = ref<File | null>(null)
const prepared = shallowRef<Awaited<ReturnType<typeof readAssistantBackup>>>()
const prices = ref<Awaited<ReturnType<typeof readMarketBackup>>>()
const writes = useLedgerWrites(ledger)
const ledgerBusy = computed(
    () =>
        writes.removing.value ||
        writes.restoring.value ||
        [writes.manual, writes.quick, writes.cards, writes.correction].some(
            ({ busy, pending }) => busy.value || pending.value,
        ),
)
const blocked = computed(() => !!prepared.value?.preview && ledgerBusy.value)
const counts = computed(() => {
    const data = prepared.value?.kind === 'assistant' && prepared.value.desktop
    if (!data) return ''
    const count = (key: string) => (Array.isArray(data[key]) ? data[key].length : 0)
    return t('fantasy.snap.counts', {
        roles: count('profiles'),
        goals: count('goals'),
        trades: count('entries'),
        stock: count('stock') + count('warehouse'),
    })
})
const ready = computed(() => (market ? !!prices.value : !!prepared.value && !blocked.value))
const exportLabel = computed(() => t(market ? 'fantasy.backup.marketExport' : 'fantasy.backup.export'))
const importLabel = computed(() => t(market ? 'fantasy.backup.marketImport' : 'fantasy.backup.import'))
const fileLabel = computed(() => t(market ? 'fantasy.backup.marketFile' : 'fantasy.backup.file'))
const clearLabel = computed(() =>
    t(market ? 'fantasy.clear.market' : desktopBackup ? 'fantasy.clear.all' : 'fantasy.clear.web'),
)
const confirming = ref(false)
const clearError = ref<MessageKey>()
const operation = ref<'export' | 'read' | 'import' | 'clear'>()
const feedback = ref<{ tone: 'danger' | 'success'; key: MessageKey }>()
const importError = ref<MessageKey>()

function errorKey(cause: unknown, fallback: MessageKey): MessageKey {
    switch (cause instanceof Error ? cause.message : cause) {
        case 'data-changed':
            return 'fantasy.clear.changed'
        case 'invalid-backup':
            return market ? 'fantasy.backup.marketInvalid' : 'fantasy.backup.invalid'
        case 'backup-too-large':
            return 'fantasy.backup.tooLarge'
        case 'desktop-required':
            return 'fantasy.backup.desktopRequired'
        case 'recovery-failed':
            return 'fantasy.backup.recoveryFailed'
        default:
            return fallback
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
    } finally {
        operation.value = undefined
    }
}

function openClear() {
    clearError.value = undefined
    feedback.value = undefined
    confirming.value = true
}

async function clearData() {
    if (!confirming.value || operation.value) return
    if (!market && ledgerBusy.value) {
        clearError.value = 'fantasy.ledger.resolvePending'
        return
    }
    operation.value = 'clear'
    clearError.value = undefined
    if (!market) writes.restoring.value = true
    try {
        const plan = await prepareClear(alarms, desktopBackup, market)
        await saveSnapshot(plan.scope, plan.text, 'clear', desktopBackup?.spaceId)
        await plan.clear()
        if (!market) {
            writes.draft.value = undefined
            emit('imported')
        }
        confirming.value = false
        feedback.value = { tone: 'success', key: market ? 'fantasy.clear.marketDone' : 'fantasy.clear.done' }
    } catch (cause) {
        clearError.value = errorKey(cause, 'fantasy.clear.failed')
    } finally {
        if (!market) writes.restoring.value = false
        operation.value = undefined
    }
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
        else prepared.value = await readAssistantBackup(next, !!desktopBackup, ledger)
    } catch (cause) {
        importError.value = errorKey(cause, market ? 'fantasy.backup.marketInvalid' : 'fantasy.backup.invalid')
    } finally {
        operation.value = undefined
    }
}

async function restore() {
    if (!ready.value || operation.value) return
    const replacesLedger = !!prepared.value?.preview
    if (replacesLedger) writes.restoring.value = true
    operation.value = 'import'
    importError.value = undefined
    try {
        if (market) {
            if (!desktopBackup || !prices.value) return
            await saveSnapshot('market', await desktopBackup.exportBackup('market'), 'before', desktopBackup?.spaceId)
            await desktopBackup.restoreBackup(prices.value.text, 'market')
        } else if (prepared.value?.kind === 'ledger') {
            if (!ledger) throw new Error('desktop-required')
            await saveSnapshot('earnings', await ledger.exportBackup(), 'before', desktopBackup?.spaceId)
            await ledger.restoreBackup(prepared.value.text)
        } else if (prepared.value) {
            await saveSnapshot('assistant', await assistantSnapshot(desktopBackup), 'before', desktopBackup?.spaceId)
            await restoreAssistantBackup(prepared.value, alarms, desktopBackup)
        }
        if (replacesLedger) writes.draft.value = undefined
        open.value = false
        if (!market) emit('imported')
        feedback.value = {
            tone: 'success',
            key: market
                ? 'fantasy.backup.marketImported'
                : prepared.value?.kind === 'ledger'
                  ? 'fantasy.ledger.restored'
                  : 'fantasy.backup.imported',
        }
    } catch (cause) {
        importError.value = errorKey(cause, 'fantasy.backup.importFailed')
    } finally {
        if (replacesLedger) writes.restoring.value = false
        operation.value = undefined
    }
}
</script>

<template>
    <section class="backup-panel" :aria-labelledby="id">
        <div class="data-row">
            <span class="data-icon" aria-hidden="true"><component :is="market ? ChartLineIcon : ArchiveIcon" /></span>
            <SectionHeader
                as="h3"
                :heading-id="id"
                :title="t(market ? 'nav.prices' : desktopBackup ? 'fantasy.backup.all' : 'fantasy.backup.title')"
                :description="
                    t(
                        market
                            ? 'fantasy.backup.marketScope'
                            : desktopBackup
                              ? 'fantasy.backup.desktopScope'
                              : 'fantasy.backup.webScope',
                    )
                "
            >
                <template #actions>
                    <Button
                        size="sm"
                        :aria-label="exportLabel"
                        :disabled="!!operation && operation !== 'export'"
                        :loading="operation === 'export'"
                        @click="download"
                    >
                        <template #icon><DownloadIcon class="zj-icon" aria-hidden="true" /></template
                        >{{ t('fantasy.backup.download') }}
                    </Button>
                    <Button
                        size="sm"
                        variant="ghost"
                        :aria-label="importLabel"
                        :disabled="!!operation"
                        aria-haspopup="dialog"
                        @click="openImport"
                    >
                        <template #icon><UploadIcon class="zj-icon" aria-hidden="true" /></template
                        >{{ t('fantasy.backup.upload') }}
                    </Button>
                    <Button
                        size="sm"
                        variant="ghost"
                        class="clear-data"
                        :aria-label="clearLabel"
                        :disabled="!!operation"
                        aria-haspopup="dialog"
                        @click="openClear"
                    >
                        <template #icon><TrashIcon class="zj-icon" aria-hidden="true" /></template
                        >{{ t('fantasy.clear.action') }}
                    </Button>
                </template>
            </SectionHeader>
        </div>
        <InlineNotice v-if="feedback" :tone="feedback.tone" role="status">{{ t(feedback.key) }}</InlineNotice>
    </section>

    <ConfirmDialog
        v-model:open="confirming"
        :title="clearLabel"
        :busy="operation === 'clear'"
        :error="clearError && t(clearError)"
        :description="
            t(market ? 'fantasy.clear.marketHint' : desktopBackup ? 'fantasy.clear.allHint' : 'fantasy.clear.webHint') +
            (accountSpace ? t('fantasy.sync.replace') : '')
        "
        :confirm-label="t('fantasy.clear.confirm')"
        :cancel-label="t('common.cancel')"
        :close-label="t('common.closeDialog')"
        @confirm="clearData"
    />

    <Dialog
        v-model:open="open"
        :title="importLabel"
        :description="t(market ? 'fantasy.backup.marketChoose' : 'fantasy.backup.choose')"
        :close-label="t('common.closeDialog')"
        :dismissible="!operation"
    >
        <div class="backup-form">
            <FileField
                :model-value="file"
                :label="fileLabel"
                accept=".json,application/json"
                :choose-label="t('common.chooseFile')"
                :empty-label="t('common.noFile')"
                :clear-label="t('common.clear')"
                :clear-aria-label="t('common.clearField', { label: fileLabel })"
                :disabled="!!operation"
                @update:model-value="selectFile"
            />
            <InlineNotice v-if="importError" tone="danger" role="alert">{{ t(importError) }}</InlineNotice>
            <InlineNotice v-else-if="prices" tone="warning" role="status">
                {{ t('fantasy.backup.replaceMarket', { prices: prices.prices, items: prices.items }) }}
            </InlineNotice>
            <InlineNotice v-else-if="prepared" tone="warning" role="status">
                <template v-if="prepared.kind === 'ledger'">{{ t('fantasy.backup.replaceLedger') }}</template>
                <template v-else>
                    {{ t(prepared.desktop ? 'fantasy.backup.replaceAll' : 'fantasy.backup.replaceLocal') }}
                    {{ counts }}
                </template>
                <template v-if="prepared.preview">
                    {{ t('fantasy.link.preview', prepared.preview) }} {{ t('fantasy.ledger.restoreTiming') }}
                </template>
            </InlineNotice>
            <InlineNotice v-if="accountSpace && ready" tone="warning">{{ t('fantasy.sync.replace') }}</InlineNotice>
            <InlineNotice v-if="blocked && operation !== 'import'" tone="warning">{{
                t('fantasy.ledger.resolvePending')
            }}</InlineNotice>
        </div>
        <template #footer>
            <Button :disabled="!!operation" @click="open = false">{{ t('common.cancel') }}</Button>
            <Button
                variant="primary"
                :disabled="!ready || operation === 'read'"
                :loading="operation === 'import'"
                @click="restore"
            >
                {{ t('fantasy.backup.confirm') }}
            </Button>
        </template>
    </Dialog>
</template>

<style scoped>
.backup-panel,
.backup-form {
    display: grid;
    gap: var(--zj-space-md);
}
.clear-data {
    color: var(--zj-status-danger-ink);
    margin-inline-start: var(--zj-space-xs);
}
</style>
