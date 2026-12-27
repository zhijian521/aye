<script setup lang="ts">
import { fantasyReviewKey } from '../sync-review'
import { inject, ref, useId } from 'vue'
import { t, type MessageKey } from '../../../localization'
import { Button, InlineNotice, PageHeading, SectionHeader, SurfacePanel, Switch } from '../../../ui'
import { PlayIcon } from '../../../ui/icons'
import FantasyLocalCopy from './FantasyLocalCopy.vue'
import type { LocalCopy, DesktopAssistantBackup } from '../../../contracts/assistant-backup'
import type { EarningsStore } from '../../../contracts/earnings'
import BusinessSettings from './BusinessSettings.vue'
import SnapshotHistory from './SnapshotHistory.vue'
import { readGhostTestMode, saveGhostTestMode } from '../recognition/ghost-test-mode'
import AssistantBackup from './AssistantBackup.vue'
import { speakAssistantText, type Alarms } from './alarms'

const { alarms, desktopBackup } = defineProps<{
    title: string
    alarms: Alarms
    desktopBackup?: DesktopAssistantBackup
    localCopy?: LocalCopy
    ledger?: EarningsStore
}>()
const { voiceEnabled } = alarms
const review = inject(fantasyReviewKey, undefined)
const restored = ref(0)
const remindersId = useId()
const testsId = useId()
const ghostTestMode = ref(readGhostTestMode())
const testError = ref<'fantasy.ghost.testWriteError' | 'fantasy.settings.voiceUnavailable'>()
const message = ref<Extract<MessageKey, 'fantasy.settings.voiceWriteError' | 'fantasy.settings.voiceUnavailable'>>()

async function changeVoice(enabled: boolean) {
    message.value = (await alarms.setVoice(enabled)) ? undefined : 'fantasy.settings.voiceWriteError'
    if (enabled && !message.value && !alarms.voicePreview()) message.value = 'fantasy.settings.voiceUnavailable'
}

function previewVoice() {
    testError.value = speakAssistantText('游戏提醒语音播报试听。') ? undefined : 'fantasy.settings.voiceUnavailable'
}

function changeGhostTestMode(enabled: boolean) {
    if (!saveGhostTestMode(enabled)) {
        testError.value = 'fantasy.ghost.testWriteError'
        return
    }
    testError.value = undefined
    ghostTestMode.value = enabled
}

function syncControl(event: Event, enabled: boolean) {
    if (event.currentTarget instanceof HTMLInputElement) event.currentTarget.checked = enabled
}

function noteRestored() {
    message.value = undefined
    restored.value++
}
</script>

<template>
    <div class="assistant-settings">
        <PageHeading :title="title" />
        <BusinessSettings :key="restored" :store="ledger" />
        <div class="settings-grid">
            <SurfacePanel
                as="section"
                class="settings-panel fantasy-panel"
                variant="raised"
                :aria-labelledby="remindersId"
            >
                <SectionHeader :heading-id="remindersId" :title="t('fantasy.settings.preferences')" />
                <Switch
                    :label="t('fantasy.settings.voice')"
                    :description="t('fantasy.settings.voiceDescription')"
                    :model-value="voiceEnabled"
                    @update:model-value="changeVoice"
                    @change="syncControl($event, voiceEnabled)"
                />
                <InlineNotice
                    v-if="message"
                    :tone="message === 'fantasy.settings.voiceWriteError' ? 'danger' : 'warning'"
                    role="status"
                >
                    {{ t(message) }}
                </InlineNotice>
            </SurfacePanel>
            <SurfacePanel as="section" class="settings-panel fantasy-panel" variant="raised" :aria-labelledby="testsId">
                <SectionHeader :heading-id="testsId" :title="t('fantasy.settings.tests')">
                    <template #actions>
                        <Button size="sm" @click="previewVoice">
                            <template #icon><PlayIcon class="zj-icon" aria-hidden="true" /></template>
                            {{ t('fantasy.settings.preview') }}
                        </Button>
                    </template>
                </SectionHeader>
                <Switch
                    :label="t('fantasy.ghost.testMode')"
                    :description="t('fantasy.settings.testHint')"
                    :model-value="ghostTestMode"
                    @update:model-value="changeGhostTestMode"
                    @change="syncControl($event, ghostTestMode)"
                />
                <InlineNotice
                    v-if="testError"
                    :tone="testError === 'fantasy.ghost.testWriteError' ? 'danger' : 'warning'"
                    role="status"
                >
                    {{ t(testError) }}
                </InlineNotice>
            </SurfacePanel>
        </div>
        <SurfacePanel
            as="section"
            variant="raised"
            class="data-panel fantasy-panel"
            :aria-label="t('fantasy.backup.manage')"
        >
            <SectionHeader :title="t('fantasy.backup.manage')">
                <template #actions
                    ><Button
                        v-if="review?.available.value"
                        size="sm"
                        aria-haspopup="dialog"
                        @click="review.open.value = true"
                        >{{ t('fantasy.sync.manage') }}</Button
                    >
                    <FantasyLocalCopy v-if="localCopy" :source="localCopy" @copied="noteRestored"
                /></template>
            </SectionHeader>
            <AssistantBackup
                :alarms="alarms"
                :desktop-backup="desktopBackup"
                :ledger="ledger"
                @imported="noteRestored"
            />
            <AssistantBackup v-if="desktopBackup" market :alarms="alarms" :desktop-backup="desktopBackup" />
            <SnapshotHistory :desktop="desktopBackup" />
        </SurfacePanel>
    </div>
</template>

<style scoped>
.assistant-settings {
    display: grid;
    gap: var(--zj-page-gap);
    min-inline-size: 0;
    inline-size: min(100%, 68rem);
    --zj-section-heading-size: var(--zj-text-section);
    --settings-gap: var(--zj-space-md);
    margin-inline: auto;
}
.settings-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 23rem), 1fr));
    gap: var(--zj-page-gap);
}
.settings-panel,
.data-panel {
    display: grid;
    align-content: start;
    gap: var(--settings-gap);
}
.data-panel :deep(.data-row) {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: var(--zj-space-md);
    --zj-section-heading-size: var(--zj-text-body);
}
.data-panel :deep(.data-icon) {
    display: grid;
    place-items: center;
    inline-size: 36px;
    block-size: 36px;
    background: var(--mh-tool-highlight);
    border-radius: var(--zj-radius);
}
.data-panel :deep(.data-icon svg) {
    inline-size: 20px;
    block-size: 20px;
}
.settings-panel > header {
    min-block-size: 28px;
}
.settings-panel :deep(.switch-field) {
    justify-self: start;
}
@media (max-height: 700px) {
    .assistant-settings {
        --zj-panel-padding: 10px 14px;
        --settings-gap: var(--zj-space-sm);
    }
}
</style>
