<script setup lang="ts">
import { ref } from 'vue'

import type { OcrEngine, OcrLanguage, OcrLine } from '../../../contracts/ocr'
import { Button, Disclosure, FileField, SelectField, TextareaField } from '../../../ui'
import ToolSection from '../tools/ToolSection.vue'
import { useScreenshotOcr } from './use-screenshot-ocr'

const props = defineProps<{ engine: OcrEngine }>()
const emit = defineEmits<{ review: [lines: readonly OcrLine[]] }>()
const languages = [
    { value: 'zh-Hans-CN', label: '简体中文' },
    { value: 'en-US', label: '英语' },
]
const language = ref<OcrLanguage>('zh-Hans-CN')
const { file, result, busy, message, choose, recognize, cancel } = useScreenshotOcr(() => props.engine)
</script>

<template>
    <ToolSection title="截图文字识别" variant="raised">
        <div class="ocr-controls">
            <FileField
                :model-value="file"
                label="截图文件（PNG / JPEG，8 MiB 以内）"
                accept="image/png,image/jpeg"
                @update:model-value="choose"
            />
            <SelectField v-model="language" label="识别语言" :options="languages" :disabled="busy" />
        </div>
        <div class="ocr-actions">
            <Button variant="primary" :loading="busy" :disabled="!file" @click="recognize(language)">识别图片</Button>
            <Button v-if="busy" @click="cancel">停止等待</Button>
        </div>
        <p v-if="message" role="status">{{ message }}</p>
        <template v-if="result">
            <p role="status">
                {{ result.engine }} · {{ result.language }} · {{ result.width }} × {{ result.height }} ·
                {{ result.lines.length }} 行
            </p>
            <p v-if="!result.lines.length">未识别到文字。</p>
            <template v-else>
                <TextareaField
                    label="识别原文，可选择复制"
                    :rows="5"
                    readonly
                    :model-value="result.lines.map(({ text }) => text).join('\n')"
                />
                <Disclosure summary="文字块与原图坐标">
                    <ul>
                        <li v-for="line in result.lines" :key="line.id">
                            {{ line.id }} · {{ line.text }}
                            <small v-if="line.bounds"
                                >（{{ Math.round(line.bounds.x) }}, {{ Math.round(line.bounds.y) }}；{{
                                    Math.round(line.bounds.width)
                                }}
                                × {{ Math.round(line.bounds.height) }}）</small
                            >
                        </li>
                    </ul>
                </Disclosure>
                <div class="ocr-actions"><Button @click="emit('review', result.lines)">用识别文字匹配</Button></div>
            </template>
        </template>
    </ToolSection>
</template>

<style scoped>
.ocr-controls {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr));
    align-items: end;
    gap: 8px;
}
.ocr-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
}
p,
ul {
    margin: 0;
    overflow-wrap: anywhere;
}
</style>
