<script setup lang="ts">
import { ref, watch } from 'vue'

import type { CharacterDraft } from '../../../contracts/characters'
import type { OcrEngine } from '../../../contracts/ocr'
import { t } from '../../../localization'
import { Button, Disclosure, TextareaField } from '../../../ui'
import ScreenshotInput from '../recognition/ScreenshotInput.vue'
import { useScreenshotOcr } from '../recognition/use-screenshot-ocr'
import type { AssetImport } from './ocr/asset-panels'
import { parseMetrics, screenshotText, type MetricImport } from './ocr/metric-import'
import { readPanel, type PanelResult } from './ocr/read-panel'

const props = defineProps<{
    draft?: Pick<CharacterDraft, 'name' | 'school' | 'server' | 'gameId'>
    engine?: OcrEngine
    disabled: boolean
    pets?: boolean
    assetOnly?: 'equipment' | 'pets'
    assetDraft?: object
}>()
const emit = defineEmits<{ apply: [data: MetricImport]; asset: [data: AssetImport] }>()
const { file, busy, result, message, choose, recognize, cancel } = useScreenshotOcr(
    () => props.engine,
    (response, image, engine) => readPanel(response, image, engine, props.draft?.school ?? ''),
)
const open = ref(false)
const text = ref('')
const error = ref('')
const unrecognized = ref<string[]>([])
const assetPanel = ref(false)

function readImage(image: File | null) {
    open.value = false
    text.value = ''
    error.value = ''
    unrecognized.value = []
    assetPanel.value = false
    choose(image)
    if (image) void recognize('zh-Hans-CN')
}

function fill(input: string, pane?: string) {
    if (!props.draft) return
    error.value = ''
    try {
        const data = parseMetrics(input, props.draft, pane)
        if (typeof data === 'string')
            error.value = t(data === 'mismatch' ? 'fantasy.metrics.mismatch' : 'fantasy.metrics.unmatched')
        else emit('apply', data)
    } catch {
        error.value = t('fantasy.metrics.badText')
    }
}

// 识别期间才监听草稿，避免迟到的结果覆盖手动修改。
watch(
    () => (busy.value ? (props.assetDraft ?? props.draft) : undefined),
    (draft, previous) => {
        if (draft && previous) {
            cancel()
            message.value = t('fantasy.metrics.draftChanged')
        }
    },
    { deep: true, flush: 'sync' },
)

watch(result, (response: PanelResult | undefined) => {
    if (!response || props.disabled) return
    text.value = screenshotText(response.lines)
    unrecognized.value = response.unrecognized ?? []
    assetPanel.value = !!response.assetPanel
    if (props.assetOnly && response.item?.group !== props.assetOnly)
        error.value = t(
            props.assetOnly === 'equipment' ? 'fantasy.metrics.gearUnknown' : 'fantasy.metrics.assetUnknown',
        )
    else if (response.item) emit('asset', response.item)
    else if (response.assetPanel === 'equipment') error.value = t('fantasy.metrics.gearUnknown')
    else if (response.assetPanel) error.value = t('fantasy.metrics.assetUnknown')
    else fill(response.fields ?? text.value, response.pane)
})

defineExpose({ busy })
</script>

<template>
    <section class="import-panel" :class="{ idle: !file && !open && !error }">
        <ScreenshotInput v-if="engine" :file="file" :disabled="disabled" @choose="readImage">
            <small v-if="pets">{{ t('fantasy.assets.petImport') }}</small>
        </ScreenshotInput>
        <div v-if="file" class="actions">
            <template v-if="busy">
                <span role="status">{{ t('fantasy.metrics.reading') }}</span>
                <Button size="sm" :disabled="disabled" @click="cancel">{{ t('fantasy.metrics.stop') }}</Button>
            </template>
            <template v-else>
                <Button v-if="message" size="sm" :disabled="disabled" @click="readImage(file)">{{
                    t('fantasy.metrics.recognize')
                }}</Button>
                <Button size="sm" variant="ghost" :disabled="disabled" @click="readImage(null)">{{
                    t('fantasy.metrics.clear')
                }}</Button>
            </template>
        </div>
        <p v-if="message || error" role="status">{{ message || error }}</p>
        <p v-if="unrecognized.length" role="status">
            {{ t('fantasy.metrics.unknownSkills', { levels: unrecognized.join('、') }) }}
        </p>
        <Disclosure v-if="!assetOnly" v-model:open="open" :summary="t('fantasy.metrics.ocr')">
            <TextareaField
                v-model="text"
                :label="t('fantasy.metrics.text')"
                :rows="3"
                maxlength="16000"
                :readonly="assetPanel"
                :disabled="busy || disabled"
                @input="error = ''"
            />
            <Button v-if="!assetPanel" size="sm" :disabled="disabled || busy || !text.trim()" @click="fill(text)">{{
                t('fantasy.metrics.fill')
            }}</Button>
        </Disclosure>
    </section>
</template>

<style scoped>
.import-panel {
    display: grid;
    min-inline-size: 0;
    gap: 5px;
    font-size: var(--zj-text-control, 13px);
}
.idle {
    flex: 1;
    grid-template-rows: 1fr auto;
}
.idle :deep(.paste-area) {
    block-size: 100%;
    flex-direction: column;
    gap: 14px;
}
.import-panel :deep(.paste-area) {
    background: transparent;
    box-shadow: none;
    border: 1px dashed var(--zj-border);
}
.import-panel :deep(.paste-area:hover) {
    background: var(--zj-panel-quiet-background);
    border-color: var(--zj-focus);
}
.import-panel :deep(.pick) {
    background: var(--zj-button-secondary-surface);
    box-shadow: var(--zj-button-secondary-shadow);
    border-radius: 99px;
    padding: 6px 10px;
}
.idle:has(.screenshot-input) {
    grid-template-rows: 1fr;
    position: relative;
}
.idle:has(.screenshot-input) .zj-disclosure {
    position: absolute;
    bottom: 6px;
    left: 8px;
    color: var(--zj-muted);
    font-size: var(--zj-text-fine, 11px);
}
.idle:has(.screenshot-input) :deep(.paste-area) {
    min-height: 148px;
}
.import-panel p {
    margin: 0;
    overflow-wrap: anywhere;
}
.actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
}
</style>
