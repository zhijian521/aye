<script setup lang="ts">
import { nextTick, ref, shallowRef, useTemplateRef } from 'vue'

import type { WindowCapture } from '../../../contracts/window-capture'
import type { OcrEngine } from '../../../contracts/ocr'
import { Button, Disclosure, SurfacePanel, TextareaField } from '../../../ui'
import ScreenshotOcr from './ScreenshotOcr.vue'
import WindowRecognition from './WindowRecognition.vue'
import { matchText, parseMatchInput, type SourceLine } from './match'
import type { WindowRecognitionState } from './window-recognition'

const props = defineProps<{
    title: string
    mode: 'ghost' | 'announcement'
    engine?: OcrEngine
    capture?: WindowCapture
    gameReminders: WindowRecognitionState
}>()
const matchHeading = useTemplateRef('matchHeading')
const toolsOpen = ref(false)
const matchError = ref('')
const text = ref('')
const sourceLines = shallowRef<readonly SourceLine[]>()
const report = shallowRef<ReturnType<typeof matchText>>()

function analyze() {
    resetMatch()
    try {
        report.value = matchText(props.mode, sourceLines.value ?? parseMatchInput(text.value))
    } catch (error) {
        matchError.value =
            error instanceof SyntaxError
                ? '文字块 JSON 无效，请核对格式。'
                : error instanceof Error
                  ? error.message
                  : '无法读取输入。'
    }
}

function review(lines: readonly SourceLine[]) {
    toolsOpen.value = true
    text.value = lines.map(({ text }) => text).join('\n')
    sourceLines.value = lines
    analyze()
    void nextTick(() => matchHeading.value?.focus())
}

function resetMatch() {
    report.value = undefined
    matchError.value = ''
}

function editText() {
    sourceLines.value = undefined
    resetMatch()
}
</script>

<template>
    <div class="recognition-page">
        <WindowRecognition
            :title="title"
            :capture="capture"
            :scene="mode"
            :game-reminders="gameReminders"
            @review="review"
        />
        <div v-if="mode === 'announcement' && toolsOpen" class="recognition-tools">
            <ScreenshotOcr v-if="engine" :engine="engine" @review="review" />

            <SurfacePanel as="section" variant="raised" aria-label="文字匹配" class="recognition-panel">
                <h2 ref="matchHeading" tabindex="-1">手动匹配与原文</h2>
                <form class="recognition-form" @submit.prevent="analyze">
                    <TextareaField
                        label="原始文本或文字块 JSON"
                        v-model="text"
                        :rows="6"
                        maxlength="16000"
                        @input="editText"
                    />
                    <div class="recognition-actions">
                        <Button variant="primary" type="submit" :disabled="!text.trim()">匹配文字</Button>
                    </div>
                </form>
                <p v-if="matchError" role="alert">{{ matchError }}</p>
                <template v-if="report">
                    <p role="status">
                        {{
                            report.status === 'matched'
                                ? '找到候选，请核对原文'
                                : report.status === 'ambiguous'
                                  ? '候选有不确定项，需人工核对'
                                  : '没有找到符合规则的内容'
                        }}
                        · 规则 v{{ report.version }}
                    </p>
                    <div v-for="(candidate, index) in report.candidates" :key="index" class="recognition-candidate">
                        <h3>{{ candidate.kind }}</h3>
                        <dl v-if="candidate.fields.length">
                            <template v-for="(field, fieldIndex) in candidate.fields" :key="fieldIndex">
                                <dt>{{ field.label }}</dt>
                                <dd>
                                    {{ field.value
                                    }}<small> · 原文 {{ field.source.map(({ id }) => id).join('、') }}</small>
                                </dd>
                            </template>
                        </dl>
                        <p v-for="message in candidate.uncertain" :key="message">{{ message }}</p>
                        <Disclosure v-if="candidate.source?.length" summary="查看原文依据">
                            <ul>
                                <li v-for="line in candidate.source" :key="line.id">{{ line.id }} · {{ line.text }}</li>
                            </ul>
                        </Disclosure>
                    </div>
                </template>
            </SurfacePanel>
        </div>
    </div>
</template>

<style scoped>
.recognition-page {
    display: grid;
    gap: var(--zj-page-gap);
    container: recognition / inline-size;
}
.recognition-page > * {
    min-inline-size: 0;
}
.recognition-tools {
    display: grid;
    gap: 12px;
}
.recognition-panel {
    display: grid;
    gap: var(--zj-space-md);
    overflow-wrap: anywhere;
}
.recognition-panel :is(h2, h3, p, dl, ul) {
    margin: 0;
}
.recognition-panel h2 {
    font-size: var(--zj-text-section);
    line-height: 1.35;
}
.recognition-panel h3 {
    font-size: var(--zj-text-section, 15px);
}
.recognition-panel :is(h2, h3) {
    font-weight: 400;
}
.recognition-form {
    display: grid;
    gap: 10px;
}
.recognition-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
}
.recognition-candidate {
    display: grid;
    gap: 8px;
    border-block-start: 1px solid var(--zj-border);
    padding-block-start: 10px;
}
.recognition-candidate dl {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 4px 12px;
}
.recognition-candidate dd {
    margin: 0;
}
</style>
