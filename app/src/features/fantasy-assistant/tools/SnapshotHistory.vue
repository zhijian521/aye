<script setup lang="ts">
import { ref, watch } from 'vue'
import type { DesktopAssistantBackup } from '../../../contracts/assistant-backup'
import { activeLocale, t } from '../../../localization'
import { Button, Dialog, SectionHeader, Switch } from '../../../ui'
import { HistoryIcon } from '../../../ui/icons'
import { preference, savePreference } from '../preferences'
import { dailyFailed, dailySnapshots, downloadSnapshot, generation, snapshotList } from './snapshots'

const props = defineProps<{ desktop?: DesktopAssistantBackup }>()
const open = ref(false)
const enabled = ref(preference('snapshots', props.desktop?.spaceId))
const failed = ref(false)
const rows = ref<Awaited<ReturnType<typeof snapshotList>>>([])
let request = 0
async function toggle(on: boolean) {
    failed.value = !savePreference('snapshots', on, props.desktop?.spaceId)
    if (failed.value) return
    enabled.value = on
    if (on && props.desktop) await dailySnapshots(props.desktop)
}
async function load() {
    const id = ++request
    failed.value = false
    try {
        const data = await snapshotList(props.desktop?.spaceId)
        if (id === request) rows.value = data
    } catch {
        if (id === request) failed.value = true
    }
}
watch([open, generation], () => {
    if (open.value) void load()
})
async function download(key: string) {
    try {
        await downloadSnapshot(key, props.desktop?.spaceId)
    } catch {
        failed.value = true
    }
}
</script>
<template>
    <section class="history" :aria-label="t('fantasy.snap.title')">
        <div class="data-row">
            <span class="data-icon" aria-hidden="true"><HistoryIcon /></span>
            <SectionHeader
                as="h3"
                :title="t('fantasy.snap.title')"
                :description="t(desktop && enabled ? 'fantasy.snap.schedule' : 'fantasy.snap.beforeHint')"
            >
                <template #actions>
                    <Switch
                        v-if="desktop"
                        :model-value="enabled"
                        :label="t('fantasy.snap.auto')"
                        @update:model-value="toggle"
                        @change="($event.target as HTMLInputElement).checked = enabled"
                    />
                    <Button size="sm" aria-haspopup="dialog" @click="open = true">{{ t('fantasy.snap.list') }}</Button>
                </template>
            </SectionHeader>
        </div>
        <p v-if="failed || (enabled && dailyFailed.has(props.desktop?.spaceId ?? 'guest'))" role="alert">
            {{ t('fantasy.snap.error') }}
            <Button v-if="enabled" size="sm" @click="toggle(true)">{{ t('common.retry') }}</Button>
        </p>
        <Dialog
            v-model:open="open"
            :title="t('fantasy.snap.list')"
            :description="t(desktop ? 'fantasy.snap.use' : 'fantasy.snap.webUse')"
            size="lg"
        >
            <p class="policy">{{ t('fantasy.snap.policy') }}</p>
            <p v-if="failed" role="alert">{{ t('fantasy.snap.error') }}</p>
            <p v-else-if="!rows.length">{{ t('fantasy.snap.empty') }}</p>
            <div v-for="row in rows" :key="row.key" class="snapshot">
                <span>{{ row.date.toLocaleString(activeLocale) }}</span>
                <span>{{
                    t(
                        row.scope === 'earnings'
                            ? 'nav.earnings'
                            : row.scope === 'market'
                              ? 'nav.prices'
                              : 'fantasy.backup.title',
                    )
                }}</span>
                <small>{{ t(`fantasy.snap.${row.reason}`) }}</small>
                <Button size="sm" @click="download(row.key)">{{ t('fantasy.snap.download') }}</Button>
            </div>
        </Dialog>
    </section>
</template>
<style scoped>
.history :deep(.switch-field) {
    margin-inline-end: var(--zj-space-md);
    font-size: var(--zj-text-control);
}
.policy {
    margin-block: 0 var(--zj-space-sm);
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
}
.snapshot {
    display: grid;
    align-items: center;
    grid-template-columns: 2fr 1fr 1fr auto;
    gap: 8px;
    border-bottom: 1px solid var(--zj-border);
    padding-block: 8px;
}
small {
    color: var(--zj-muted);
}
</style>
