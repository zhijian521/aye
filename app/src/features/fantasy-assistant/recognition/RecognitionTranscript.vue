<script setup lang="ts">
import { ref } from 'vue'
import { t } from '../../../localization'
import { Disclosure } from '../../../ui'
import type { WindowRecognitionState } from './window-recognition'

const { recognition } = defineProps<{ recognition: Pick<WindowRecognitionState, 'scan' | 'timing'> }>()
const { scan, timing } = recognition
const open = ref(false)
</script>

<template>
    <Disclosure v-model:open="open" :summary="t('fantasy.ocr.transcript')" class="capture-detail">
        <!-- 收起时保留折叠动画所需的高度，暂停逐帧渲染；会话清空时仍移除原文。 -->
        <div v-if="scan" v-memo="[open && scan]" class="scan-content">
            <div class="scan-meta">
                <span>{{
                    t('fantasy.ocr.lastRead', {
                        time: new Date(scan.at).toLocaleTimeString('zh-CN'),
                        count: scan.lines.length,
                    })
                }}</span>
                <span v-if="timing">{{ t('fantasy.ocr.duration', { value: `${timing.duration} ms` }) }}</span>
                <span v-if="timing">{{
                    t('fantasy.ocr.interval', { value: timing.interval === undefined ? '—' : `${timing.interval} ms` })
                }}</span>
            </div>
            <p v-if="scan.lines.length" class="scan-text" tabindex="0">
                {{ scan.lines.map(({ text }) => text).join('\n') }}
            </p>
            <p v-else class="scan-meta">{{ t('fantasy.ocr.noText') }}</p>
        </div>
        <p v-else class="scan-meta">{{ t('fantasy.ocr.noScan') }}</p>
    </Disclosure>
</template>

<style scoped>
.scan-content {
    display: grid;
    gap: var(--zj-space-sm);
    min-inline-size: 0;
}
.scan-meta {
    display: flex;
    flex-wrap: wrap;
    margin: 0;
    gap: var(--zj-space-xs) var(--zj-space-md);
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
    font-variant-numeric: tabular-nums;
}
.scan-text {
    margin: 0;
    padding: var(--zj-space-sm);
    border-radius: 6px;
    background: color-mix(in srgb, var(--zj-ink) 7%, transparent);
    font-size: var(--zj-text-control);
    line-height: 1.6;
    white-space: pre-wrap;
    max-block-size: 12rem;
    overflow: auto;
    overflow-wrap: anywhere;
}
.scan-text:focus-visible {
    outline: 2px solid var(--zj-focus);
}
</style>
