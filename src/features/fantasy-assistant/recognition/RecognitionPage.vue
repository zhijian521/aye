<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useTemplateRef } from 'vue'

import type { WindowCapture } from '../../../contracts/window-capture'
import type { OcrEngine, OcrLanguage, OcrResult } from '../../../contracts/ocr'
import { Button, PageHeading, SelectField, SurfacePanel } from '../../../ui'
import TaskCoordinate from './TaskCoordinate.vue'
import WindowRecognition from './WindowRecognition.vue'
import { matchText, parseMatchInput } from './match'
import type { Scene, SourceLine } from './match'

const props = defineProps<{ title: string; back?: () => void; mode: 'ocr' | 'ghost' | 'announcement'; engine?: OcrEngine; capture?: WindowCapture }>()
const recognitionTimeoutMs = 20_000
const maxBytes = 8 * 1024 * 1024
const languages = [{ value: 'zh-Hans-CN', label: '简体中文' }, { value: 'en-US', label: '英语' }]
const scenes = [{ value: 'character', label: '角色名称 / 等级' }, { value: 'announcement', label: '系统公告' }, { value: 'ghost', label: '大小鬼任务' }]
const language = ref<OcrLanguage>('zh-Hans-CN')
const selectedScene = ref<Scene>('character')
const scene = computed(() => props.mode === 'ghost' || props.mode === 'announcement' ? props.mode : selectedScene.value)
const file = shallowRef<File>()
const result = shallowRef<OcrResult>()
const busy = ref(false)
const ocrMessage = ref('')
const matchHeading = useTemplateRef('matchHeading')
const toolsOpen = ref(false)
const matchError = ref('')
const text = ref('')
const sourceLines = shallowRef<readonly SourceLine[]>()
const report = shallowRef<ReturnType<typeof matchText>>()
let run = 0
let timer: ReturnType<typeof setTimeout> | undefined

const errorMessages: Readonly<Record<string, string>> = {
  'unsupported': '当前平台未提供离线 OCR。仍可粘贴文字试用匹配。',
  'invalid-image': '无法读取这张图片，请使用有效的 PNG 或 JPEG。',
  'image-too-large': '图片超出文件或像素上限，请先裁剪后重试。',
  'language-unavailable': '系统没有对应的 OCR 语言能力。可在 Windows 语言设置中安装，或换用其他可用语言。',
  'busy': '上一张图片仍在识别，请稍后再试。',
}

function invalidate() {
  run += 1
  busy.value = false
  clearTimeout(timer)
}

function choose(event: Event) {
  invalidate()
  file.value = (event.currentTarget as HTMLInputElement).files?.[0]
  result.value = undefined
  ocrMessage.value = ''
}

async function recognize() {
  const input = file.value
  const engine = props.engine
  if (!engine || !input || busy.value) return
  if (input.size > maxBytes) {
    ocrMessage.value = errorMessages['image-too-large']
    return
  }
  const request = ++run
  const selectedLanguage = language.value
  busy.value = true
  result.value = undefined
  ocrMessage.value = ''
  timer = setTimeout(() => {
    invalidate()
    ocrMessage.value = '等待超时，已停止接收结果。可以稍后重试。'
  }, recognitionTimeoutMs)
  try {
    const bytes = new Uint8Array(await input.arrayBuffer())
    if (request !== run) return
    const response = await engine.recognize(bytes, selectedLanguage)
    if (request === run) result.value = response
  } catch (error) {
    if (request === run) ocrMessage.value = typeof error === 'string' && errorMessages[error]
      ? errorMessages[error] : '识别失败，请换一张图片后重试。'
  } finally {
    if (request === run) invalidate()
  }
}

function cancel() {
  invalidate()
  ocrMessage.value = '已停止等待，不使用这次识别结果。'
}

function analyze() {
  matchError.value = ''
  report.value = undefined
  try {
    report.value = matchText(scene.value, sourceLines.value ?? parseMatchInput(text.value))
  } catch (error) {
    matchError.value = error instanceof SyntaxError ? '文字块 JSON 无效，请核对格式。'
      : error instanceof Error ? error.message : '无法读取输入。'
  }
}

function review(lines: readonly SourceLine[]) {
  toolsOpen.value = true
  text.value = lines.map(({ text }) => text).join('\n')
  sourceLines.value = lines
  analyze()
  void nextTick(() => matchHeading.value?.focus())
}

function useOcr() {
  if (result.value) review(result.value.lines)
}

function resetMatch() {
  report.value = undefined
  matchError.value = ''
}

function editText() {
  sourceLines.value = undefined
  resetMatch()
}

onBeforeUnmount(invalidate)
</script>

<template>
  <div class="workbench-view recognition-page">
    <PageHeading v-if="mode === 'ocr'" :title="title" description="主动选择单张本地图片；不上传、不保存原图。" />
    <WindowRecognition v-else :title="title" :back="back" :capture="capture" :scene="mode" @review="review" />
    <div v-show="mode === 'ocr' || toolsOpen" class="recognition-tools">
      <SurfacePanel v-if="engine || mode === 'ocr'" as="section" variant="quiet" aria-label="截图文字识别" class="recognition-panel">
        <p v-if="!engine">截图识别目前在 Windows 桌面版试用。在下方可以独立粘贴文字进行匹配。</p>
        <template v-else>
          <div class="recognition-controls">
            <label class="zj-field">
              <span class="zj-field-label">截图文件（PNG / JPEG，8 MiB 以内）</span>
              <input class="zj-field-control" type="file" accept="image/png,image/jpeg" @change="choose">
            </label>
            <SelectField v-model="language" label="识别语言" :options="languages" :disabled="busy" />
          </div>
          <div class="recognition-actions">
            <Button variant="primary" :loading="busy" :disabled="!file" @click="recognize">识别图片</Button>
            <Button v-if="busy" @click="cancel">停止等待</Button>
          </div>
          <p v-if="ocrMessage" role="status">{{ ocrMessage }}</p>
          <template v-if="result">
            <p role="status">{{ result.engine }} · {{ result.language }} · {{ result.width }} × {{ result.height }} · {{ result.lines.length }} 行</p>
            <p v-if="!result.lines.length">未识别到文字。</p>
            <template v-else>
              <label class="zj-field">
                <span class="zj-field-label">识别原文，可选择复制</span>
                <textarea class="zj-field-control" rows="5" readonly :value="result.lines.map((line) => line.text).join('\n')" />
              </label>
              <details>
                <summary>文字块与原图坐标</summary>
                <ul>
                  <li v-for="line in result.lines" :key="line.id">
                    {{ line.id }} · {{ line.text }}
                    <small v-if="line.bounds">（{{ Math.round(line.bounds.x) }}, {{ Math.round(line.bounds.y) }}；{{ Math.round(line.bounds.width) }} × {{ Math.round(line.bounds.height) }}）</small>
                  </li>
                </ul>
              </details>
              <Button @click="useOcr">用识别文字匹配</Button>
            </template>
          </template>
        </template>
      </SurfacePanel>

      <SurfacePanel as="section" variant="quiet" aria-label="文字匹配" class="recognition-panel">
        <h2 ref="matchHeading" tabindex="-1">{{ mode === 'ocr' ? '独立文字匹配' : '手动匹配与原文' }}</h2>
        <form class="recognition-form" @submit.prevent="analyze">
          <SelectField v-if="mode === 'ocr'" v-model="selectedScene" label="匹配场景" :options="scenes" @update:model-value="resetMatch" />
          <label class="zj-field">
            <span class="zj-field-label">原始文本或文字块 JSON</span>
            <textarea v-model="text" class="zj-field-control" rows="6" maxlength="16000" @input="editText" />
          </label>
          <div class="recognition-actions"><Button variant="primary" type="submit" :disabled="!text.trim()">匹配文字</Button></div>
        </form>
        <p v-if="matchError" role="alert">{{ matchError }}</p>
        <template v-if="report">
          <p role="status">{{ report.status === 'matched' ? '找到候选，请核对原文' : report.status === 'ambiguous' ? '候选有不确定项，需人工核对' : '没有找到符合规则的内容' }} · 规则 v{{ report.version }}</p>
          <div v-for="(candidate, index) in report.candidates" :key="index" class="recognition-candidate">
            <h3>{{ candidate.kind }}</h3>
            <dl v-if="candidate.fields.length">
              <template v-for="(field, fieldIndex) in candidate.fields" :key="fieldIndex">
                <dt>{{ field.label }}</dt>
                <dd>{{ field.value }}<small> · 原文 {{ field.source.map(({ id }) => id).join('、') }}</small></dd>
              </template>
            </dl>
            <p v-for="message in candidate.uncertain" :key="message">{{ message }}</p>
            <TaskCoordinate v-if="candidate.position" :position="candidate.position" />
            <details v-if="candidate.source?.length">
              <summary>查看原文依据</summary>
              <ul><li v-for="line in candidate.source" :key="line.id">{{ line.id }} · {{ line.text }}</li></ul>
            </details>
          </div>
        </template>
      </SurfacePanel>
    </div>
  </div>
</template>

<style scoped>
.recognition-page { display: grid; gap: 12px; container: recognition / inline-size; }
.recognition-tools { display: grid; gap: 12px; }
.recognition-panel { display: grid; gap: 12px; padding: 16px; overflow-wrap: anywhere; }
.recognition-panel :is(h2, h3, p, dl, ul) { margin: 0; }
.recognition-panel h2 { font-size: 17px; }
.recognition-panel h3 { font-size: 15px; }
.recognition-panel :is(h2, h3) { font-weight: 400; }
.recognition-form { display: grid; gap: 10px; }
.recognition-controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 190px), 1fr)); align-items: end; gap: 12px; }
.recognition-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.recognition-panel textarea { resize: vertical; min-block-size: 5rem; }
.recognition-candidate { display: grid; gap: 8px; border-block-start: 1px solid var(--zj-border); padding-block-start: 10px; }
.recognition-candidate dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 4px 12px; }
.recognition-candidate dd { margin: 0; }
</style>
