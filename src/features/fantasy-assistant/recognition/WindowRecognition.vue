<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
import type { CaptureOffer, WindowCapture } from '../../../contracts/window-capture'
import { Button, SelectField, SurfacePanel } from '../../../ui'
import { matchText } from './match'
import type { SourceLine } from './match'

const { capture, scene, speak } = defineProps<{ capture: WindowCapture; scene: 'announcement' | 'ghost'; speak?: (text: string) => void }>()
const emit = defineEmits<{ review: [lines: readonly SourceLine[]] }>()
const intervalMs = 4_000
const timeoutMs = 18_000
const duplicateMs = 120_000
const maxHistory = 12
const errors: Record<string, string> = {
  'capture-target-gone': '目标窗口已关闭、隐藏或更名。请刷新窗口列表后重新选择。',
  'capture-unavailable': '捕获不到窗口画面。请恢复窗口；如仍无法读取，请使用截图文件或粘贴文字。',
  'capture-stopped': '监听会话已结束。',
  'language-unavailable': 'Windows 没有可用的简体中文 OCR，请到语言设置检查。',
  'image-too-large': '窗口尺寸超过 OCR 上限，请缩小窗口后重试。',
  'unsupported': '当前系统不支持选择和读取窗口。',
  'busy': '另一张截图正在处理，请稍后重试。',
}
const windows = shallowRef<CaptureOffer[]>([])
const options = computed(() => windows.value.map(({ id, title }) => ({ value: String(id), label: `${title} · #${id}` })))
const selected = ref('')
const title = ref('')
const message = ref('先列出窗口并明确选择目标，监听不会自动开启。')
const busy = ref(false)
const active = ref(false)
interface Hit { key: string; at: number; kind: string; summary: string; warning: string; lines: readonly SourceLine[] }
const history = shallowRef<Hit[]>([])
const seen = new Map<string, number>()
let session: number | undefined
let generation = 0
let interval: ReturnType<typeof setTimeout> | undefined
let timeout: ReturnType<typeof setTimeout> | undefined

function explain(error: unknown) {
  return typeof error === 'string' && errors[error] ? errors[error] : '窗口识别失败，可改用截图文件或粘贴文字。'
}

async function list() {
  const token = ++generation
  busy.value = true
  timeout = setTimeout(() => stop('窗口列表超时。'), timeoutMs)
  selected.value = ''
  try {
    const result = await capture.list()
    if (token !== generation) return
    windows.value = result
    message.value = result.length ? '请选择一个窗口。' : '未找到可选窗口。'
  } catch (error) {
    if (token === generation) message.value = explain(error)
  } finally {
    if (token === generation) {
      clearTimeout(timeout)
      busy.value = false
    }
  }
}

function release(id: number) {
  void capture.stop(id).catch(() => {})
}

function stop(reason = '监听已停止。') {
  generation++
  clearTimeout(interval)
  clearTimeout(timeout)
  active.value = false
  busy.value = false
  const old = session
  session = undefined
  if (old !== undefined) {
    selected.value = ''
    windows.value = []
    release(old)
  }
  message.value = reason
}

async function start() {
  const offer = windows.value.find(({ id }) => String(id) === selected.value)
  if (!offer || busy.value || active.value) return
  const token = ++generation
  busy.value = true
  title.value = offer.title
  message.value = '正在启用所选窗口…'
  timeout = setTimeout(() => stop('启动超时，已停止等待。'), timeoutMs)
  try {
    const id = await capture.start(offer.id)
    if (token !== generation) return release(id)
    clearTimeout(timeout)
    history.value = []
    seen.clear()
    session = id
    busy.value = false
    active.value = true
    void sample(token, id)
  } catch (error) {
    if (token === generation) stop(explain(error))
  }
}

async function sample(token: number, id: number) {
  timeout = setTimeout(() => stop('窗口识别超时，已停止接收结果。'), timeoutMs)
  try {
    const frame = await capture.read(id)
    if (token !== generation) return
    const at = Date.now()
    const matches = matchText(scene, frame.lines)
    message.value = `监听中 · 最近扫描 ${new Date(at).toLocaleTimeString('zh-CN')} · ${frame.lines.length} 行文字`
    for (const [key, last] of seen) if (at - last > duplicateMs) seen.delete(key)
    const fresh: Hit[] = []
    for (const candidate of matches.candidates) {
      const summary = candidate.fields.map(({ value }) => value).join(' · ')
      const warning = candidate.uncertain.join('；')
      const fingerprint = scene === 'announcement'
        ? candidate.source.map(({ text }) => text).join(' ').normalize('NFKC').replace(/\s+/g, '')
        : `${candidate.kind}:${summary}:${warning}`
      if (seen.has(fingerprint)) {
        seen.set(fingerprint, at)
        continue
      }
      if (seen.size >= 120) seen.delete(seen.keys().next().value!)
      seen.set(fingerprint, at)
      fresh.push({ key: `${at}:${fingerprint}`, at, kind: candidate.kind, summary, warning, lines: candidate.source })
    }
    if (fresh.length) {
      history.value = [...fresh.reverse(), ...history.value].slice(0, maxHistory)
      const first = fresh.find(({ warning }) => !warning)
      if (scene === 'announcement' && first) speak?.(`${first.kind}，${first.summary}`)
    }
  } catch (error) {
    if (token !== generation) return
    if (error !== 'busy') return stop(explain(error))
    message.value = '监听中 · 离线 OCR 忙，稍后重试。'
  } finally {
    if (token === generation) {
      clearTimeout(timeout)
      interval = setTimeout(() => void sample(token, id), intervalMs)
    }
  }
}

onBeforeUnmount(() => stop())
</script>

<template>
  <SurfacePanel as="section" aria-label="窗口监听" class="window-recognition">
    <h2>窗口监听</h2>
    <p>只识别选定窗口的可读取客户区；不会保存截图或文字，不会操作游戏。离开本页会停止监听。</p>
    <SelectField v-if="windows.length" v-model="selected" label="目标窗口" :options="options" placeholder="请选择窗口" :disabled="active || busy" />
    <div class="capture-controls">
      <Button :disabled="active || busy" @click="list">{{ windows.length ? '刷新窗口列表' : '列出窗口' }}</Button>
      <Button v-if="!active" variant="primary" :disabled="!selected || busy" @click="start">开始监听</Button>
      <Button v-if="active || busy" variant="primary" @click="stop()">停止监听</Button>
    </div>
    <p v-if="active">目标：{{ title }}</p>
    <p role="status">{{ message }}</p>
    <ol v-if="history.length" aria-label="最近识别候选">
      <li v-for="hit in history" :key="hit.key">
        <div><small>{{ new Date(hit.at).toLocaleTimeString('zh-CN') }} · </small><span>{{ hit.kind }}{{ hit.summary ? ` · ${hit.summary}` : '' }}</span><p v-if="hit.warning">{{ hit.warning }}</p></div>
        <Button @click="emit('review', hit.lines)">查看原文与候选</Button>
      </li>
    </ol>
  </SurfacePanel>
</template>

<style scoped>
.window-recognition { display: grid; gap: 12px; margin-block-end: 14px; padding: 16px; overflow-wrap: anywhere; }
.window-recognition :is(h2, p, ol) { margin: 0; }
.window-recognition h2 { font-size: 17px; font-weight: 400; }
.capture-controls, .window-recognition li { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; }
.window-recognition ol { display: grid; gap: 6px; padding: 0; list-style: none; }
.window-recognition li { justify-content: space-between; padding-block: 8px; border-block-start: 1px solid var(--zj-border); }
</style>
