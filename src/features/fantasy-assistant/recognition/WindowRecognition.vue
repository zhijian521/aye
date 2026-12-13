<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'

import type { CaptureOffer, WindowCapture } from '../../../contracts/window-capture'
import { PlayIcon, SquareIcon } from '../../../ui/icons'
import { t } from '../../../localization'
import { Button, Disclosure, PageHeading, SelectField, StatusBadge, Switch, TextareaField } from '../../../ui'
import ToolMultiPicker from '../tools/ToolMultiPicker.vue'
import ToolSection from '../tools/ToolSection.vue'
import { speakAssistantText } from '../tools/alarms'
import TaskCoordinate from './TaskCoordinate.vue'
import { hasLikelyGhostRange } from './ghost-range'
import { defaultReminders, reminderKey, reminderPreferences, sceneNames } from './reminder-preferences'
import { matchLiveGhost, matchText, parseMatchInput } from './match'
import type { SourceLine } from './match'

const { title, capture, scene } = defineProps<{ title: string; capture?: WindowCapture; scene: 'announcement' | 'ghost' }>()
const emit = defineEmits<{ review: [lines: readonly SourceLine[]] }>()
const busyRetryMs = 40
const timeoutMs = 18_000
const maxHistory = 3
const errors: Record<string, string> = {
  'capture-target-gone': '目标窗口已关闭、隐藏或更名。请刷新窗口列表后重新选择。',
  'capture-minimized': '目标窗口已最小化。请从任务栏还原后再开始。',
  'capture-unavailable': '捕获不到窗口画面。请恢复窗口后重试。',
  'capture-stopped': '监听会话已结束。',
  'image-too-large': '窗口尺寸超过 OCR 上限，请缩小窗口后重试。',
  'unsupported': '当前系统不支持选择和读取窗口。',
  'busy': '另一张截图正在处理，请稍后重试。',
}
const windows = shallowRef<CaptureOffer[]>([])
const options = computed(() => windows.value.map(({ id, title }) => ({ value: String(id), label: `${title} · #${id}` })))
const selected = ref('')
const selectedLabel = computed(() => options.value.find(({ value }) => value === selected.value)?.label)
const target = ref('')
const refreshButton = useTemplateRef<InstanceType<typeof Button>>('refreshButton')
const message = ref('')
const busy = ref(false)
const active = ref(false)
const reminderTypes = new Map([
  ['封妖', { portrait: 'reminder/reminder-fengyao.webp', detail: '按所选地图提醒封妖公告' }],
  ['妖王', { portrait: 'pet-portrait/pet-2087.webp', detail: '挖宝触发的妖王刷新' }],
  ['梦魇夜叉', { portrait: 'pet-portrait/pet-2107.webp', detail: '携宝龙龟刷新' }],
  ['衣冠古丘', { portrait: 'pet-portrait/pet-2076.webp', detail: '墓碑出现公告' }],
  ['星宿', { label: '二十八星宿', portrait: 'pet-portrait/pet-2061.webp', detail: '星宿现身公告' }],
  ['幼儿园', { label: '宝宝幼儿园', portrait: 'pet-portrait/pet-2041.webp', detail: '挖宝放出的宝宝及所在地图' }],
])
const reminderLabels = { fengyao: '封妖', yaowang: '妖王', yecha: '梦魇夜叉', yiguan: '衣冠古丘', stars: '星宿', nursery: '幼儿园' }
const iconBase = import.meta.env.BASE_URL + 'game/icons/'
const enabledReminders = ref<Record<string, boolean>>({ ...defaultReminders })
const selectedScenes = ref<string[]>([])
const voiceEnabled = ref(false)
const preferencesError = ref('')
const highProbability = ref(true)
if (scene === 'announcement') {
  try {
    const saved = reminderPreferences(JSON.parse(localStorage.getItem(reminderKey) ?? 'null'))
    voiceEnabled.value = saved.voice
    enabledReminders.value = saved.enabled
    selectedScenes.value = saved.scenes
  } catch { preferencesError.value = '无法读取提醒设置。' }
  watch([enabledReminders, selectedScenes, voiceEnabled], () => {
    try {
      localStorage.setItem(reminderKey, JSON.stringify({ enabled: enabledReminders.value, scenes: selectedScenes.value, voice: voiceEnabled.value }))
      preferencesError.value = ''
    } catch { preferencesError.value = '无法保存提醒设置。' }
  }, { deep: true })
}
const voiceError = ref('')
const scan = shallowRef<{ at: number; lines: readonly SourceLine[] }>()
const timing = shallowRef<{ completed: number; duration: number; interval?: number }>()
const taskMaps = shallowRef<ReturnType<typeof matchText>['candidates']>([])
const testEnabled = ref(false)
const testText = ref('钟馗抓鬼：去建邺城（204，107）附近抓鬼。')
const testReport = shallowRef<ReturnType<typeof matchText>>()
const testError = ref(false)
const visibleTasks = computed(() => {
  const candidates = testReport.value?.candidates ?? taskMaps.value
  return [...new Map(candidates.map(task => [task.kind, task])).values()]
})
const hasLikelyRange = computed(() => highProbability.value && visibleTasks.value.some(({ position }) => position && hasLikelyGhostRange(position)))
const hasRange = computed(() => visibleTasks.value.some(({ position }) => position?.precision === 'range'))
interface Hit { key: string; at: number; kind: string; summary: string; lines: readonly SourceLine[] }
const history = shallowRef<Hit[]>([])
const status = computed(() => !capture ? scene === 'ghost' ? '浏览器预览里读不到屏幕' : '请在桌面应用中使用' : active.value ? (scene === 'ghost' ? '识别中' : '监听中') : busy.value ? '请稍候' : '未开始')
const actionLabel = computed(() => {
  if (busy.value) return '取消等待'
  if (scene === 'ghost') return active.value ? '停止识别' : '开始识别'
  return active.value ? '停止监听' : '开始监听'
})
const timeText = (at: number) => new Date(at).toLocaleTimeString('zh-CN')
let session: number | undefined
let generation = 0
let retry: ReturnType<typeof setTimeout> | undefined
let timeout: ReturnType<typeof setTimeout> | undefined

function explain(error: unknown) {
  if (error === 'vulkan-unavailable') return t('fantasy.ocr.vulkanUnavailable')
  return typeof error === 'string' && errors[error] ? errors[error] : '窗口识别失败，请刷新窗口列表后重试。'
}

function clearTest() {
  testReport.value = undefined
  testError.value = false
}

function runTest() {
  if (!testEnabled.value || active.value || busy.value || !testText.value.trim()) return
  clearTest()
  try {
    testReport.value = matchText('ghost', parseMatchInput(testText.value))
  } catch {
    testError.value = true
  }
}

async function list() {
  if (!capture || active.value || busy.value) return
  const token = ++generation
  busy.value = true
  timeout = setTimeout(() => stop('窗口列表超时。'), timeoutMs)
  selected.value = ''
  try {
    const result = await capture.list()
    if (token !== generation) return
    windows.value = result
    const chat = result.find(({ title }) => title.trim() === '聊天窗口' || (/聊天窗口|独立聊天/.test(title) && /梦幻西游|mhtab/i.test(title)))
    const game = result.find(({ title }) => /^梦幻西游\s*ONLINE/i.test(title) && !/独立聊天|聊天窗口/.test(title))
    const recommended = scene === 'announcement' ? chat ?? game : game
    selected.value = recommended ? String(recommended.id) : ''
    message.value = recommended ? '' : result.length ? '请选择一个窗口。' : '未找到可选窗口。'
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
  void capture?.stop(id).catch(() => {})
}

function stop(reason = scene === 'ghost' ? '识别已停止。' : '监听已停止。') {
  generation++
  clearTimeout(retry)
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
  if (scene === 'ghost') {
    taskMaps.value = []
  }
  message.value = reason
}

async function start() {
  const offer = windows.value.find(({ id }) => String(id) === selected.value)
  if (!capture || !offer || busy.value || active.value) return
  clearTest()
  testEnabled.value = false
  const token = ++generation
  busy.value = true
  target.value = offer.title
  message.value = '正在启用所选窗口…'
  timeout = setTimeout(() => stop('启动超时，已停止等待。'), timeoutMs)
  try {
    const id = await capture.start(offer.id)
    if (token !== generation) return release(id)
    clearTimeout(timeout)
    history.value = []
    scan.value = undefined
    timing.value = undefined
    taskMaps.value = []
    session = id
    busy.value = false
    active.value = true
    void sample(token, id)
  } catch (error) {
    if (token === generation) stop(explain(error))
  }
}

function toggle() {
  if (!active.value && !busy.value) return void start()
  stop()
  void nextTick(() => refreshButton.value?.$el.focus())
}

async function sample(token: number, id: number) {
  if (!capture) return
  const started = performance.now()
  let wasBusy = false
  timeout = setTimeout(() => stop('窗口识别超时，已停止接收结果。'), timeoutMs)
  try {
    const frame = await capture.read(id, scene)
    if (token !== generation) return
    const completed = performance.now()
    const previous = timing.value?.completed
    timing.value = {
      completed,
      duration: Math.round(completed - started),
      interval: previous === undefined ? undefined : Math.round(completed - previous),
    }
    const at = Date.now()
    message.value = ''
    if (scene === 'ghost') {
      // 每种任务仅展示这次扫描的最新候选，不在失效时继续画旧坐标。
      taskMaps.value = matchLiveGhost(frame.lines)
      return
    }
    scan.value = { at, lines: frame.lines }
    const fresh: Hit[] = []
    for (const hit of frame.announcements ?? []) {
      const kind = reminderLabels[hit.kind]
      if (!enabledReminders.value[kind]) continue
      if (kind === '封妖' && selectedScenes.value.length && !selectedScenes.value.includes(hit.scene)) continue
      fresh.push({ key: hit.id, at: hit.at, kind, summary: [hit.scene, hit.coordinates].filter(Boolean).join(' · '),
        lines: [{ id: hit.id, text: hit.text }] })
    }
    if (fresh.length) {
      if (voiceEnabled.value) {
        for (const hit of fresh) {
          speakAssistantText(`${hit.kind}，${hit.summary}`)
        }
      }
      history.value = [...fresh.reverse(), ...history.value].slice(0, maxHistory)
    }
  } catch (error) {
    if (token !== generation) return
    if (error !== 'busy') return stop(explain(error))
    wasBusy = true
    message.value = '监听中 · 离线 OCR 忙，稍后重试。'
  } finally {
    if (token === generation) {
      clearTimeout(timeout)
      if (wasBusy) retry = setTimeout(() => void sample(token, id), busyRetryMs)
      else void sample(token, id)
    }
  }
}

function previewVoice() {
  voiceError.value = speakAssistantText('游戏提醒语音播报试听。') ? '' : '当前运行环境不支持语音。'
}

onMounted(() => void list())
onBeforeUnmount(() => stop())
</script>

<template>
  <PageHeading :title="title">
    <template #actions>
      <Button ref="refreshButton" size="sm" :disabled="!capture || active || busy"
        :aria-label="windows.length ? '刷新窗口列表' : '列出窗口'" @click="list">刷新</Button>
      <Button variant="primary" size="sm" :disabled="!selected && !busy" @click="toggle">
        <template #icon><component :is="active || busy ? SquareIcon : PlayIcon" class="zj-icon" aria-hidden="true" /></template>
        {{ actionLabel }}
      </Button>
    </template>
  </PageHeading>
  <section aria-label="窗口监听" class="window-recognition">
    <ToolSection v-if="scene === 'ghost'" title="任务地图" variant="glass" class="capture-panel">
      <template v-if="hasRange || testReport" #actions>
        <div class="map-legend" aria-label="地图图例">
          <StatusBadge v-if="testReport" variant="raised" tone="warning" role="status" dot>{{ t('fantasy.ghost.testResult') }}</StatusBadge>
          <StatusBadge v-if="hasRange" variant="raised"><template #icon><i aria-hidden="true"></i></template>官方 ±50</StatusBadge>
          <StatusBadge v-if="hasLikelyRange" variant="raised" class="map-likely"><template #icon><i aria-hidden="true"></i></template>高概率区域</StatusBadge>
        </div>
      </template>
      <div v-for="task in visibleTasks" :key="task.kind" class="map-item">
        <div class="map-title"><StatusBadge variant="raised">{{ task.kind }}</StatusBadge><span>{{ task.fields.find(({ label }) => label === '地图')?.value || '地图待确认' }}</span></div>
        <TaskCoordinate v-if="task.position" :position="task.position" :high-probability="highProbability" />
        <p v-if="task.uncertain.length" class="capture-note">{{ task.uncertain.join('；') }}</p>
      </div>
      <div v-if="!visibleTasks.length" class="map-empty">
        <p>{{ testReport ? t('fantasy.ghost.testEmpty') : active ? '等待识别任务栏' : '还没有读到任务' }}</p>
      </div>
    </ToolSection>
    <ToolSection v-else title="最近提醒" variant="glass" class="capture-panel">
      <ol v-if="history.length" class="reminder-history" aria-label="最近识别候选">
        <li v-for="hit in history" :key="hit.key" class="reminder-entry" :aria-label="`${hit.kind} · ${hit.summary}`">
          <img class="reminder-portrait" :src="iconBase + reminderTypes.get(hit.kind)!.portrait" alt="" draggable="false">
          <details>
            <summary class="reminder-summary">
              <StatusBadge variant="raised">{{ reminderTypes.get(hit.kind)?.label ?? hit.kind }}</StatusBadge>
              <time :datetime="new Date(hit.at).toISOString()">{{ timeText(hit.at) }}</time>
              <span class="reminder-place">{{ hit.summary || '查看公告' }}</span>
            </summary>
            <p class="transcript">{{ hit.lines.map(({ text }) => text).join('\n') }}</p>
            <Button size="sm" @click="emit('review', hit.lines)">查看原文与候选</Button>
          </details>
        </li>
      </ol>
      <p v-else class="capture-empty">{{ active ? '等待匹配的系统公告' : '暂无提醒' }}</p>
      <Disclosure summary="识别详情" class="capture-detail">
        <div v-if="scan" class="capture-detail-content">
          <p class="capture-note">最近读取 {{ timeText(scan.at) }} · {{ scan.lines.length }} 行</p>
          <p v-if="scan.lines.length" class="transcript">{{ scan.lines.map(({ text }) => text).join('\n') }}</p>
        </div>
        <p v-else class="capture-note">暂无识别记录。</p>
      </Disclosure>
    </ToolSection>

    <ToolSection class="capture-panel" :title="scene === 'ghost' ? '识别设置' : '监听设置'" variant="glass">
      <SelectField v-model="selected" truncate :title="selectedLabel"
        :label="scene === 'ghost' ? '监听窗口' : '目标窗口'" :options="options"
        :placeholder="scene === 'ghost' ? '请选择游戏窗口' : '请选择独立聊天窗口'" :disabled="!windows.length || active || busy"
        :description="scene === 'announcement' ? '请先在游戏中弹出独立聊天窗口' : undefined" />
      <div class="capture-row">
        <StatusBadge variant="raised" :tone="active ? 'success' : busy ? 'pending' : 'neutral'" role="status" dot>{{ status }}</StatusBadge>
      </div>
      <p v-if="message && capture" class="capture-note" role="status">{{ message }}</p>
      <small v-if="active" class="capture-note capture-target" :title="target">目标：{{ target }}</small>
      <div v-if="active" class="capture-timing capture-note">
        <span>{{ t('fantasy.ocr.duration', { value: timing ? `${timing.duration} ms` : '—' }) }}</span>
        <span>{{ t('fantasy.ocr.interval', { value: timing?.interval === undefined ? '—' : `${timing.interval} ms` }) }}</span>
      </div>

      <template v-if="scene === 'announcement'">
        <div class="capture-row capture-line">
          <span>语音播报</span>
          <div class="capture-actions">
            <Button size="sm" :disabled="!capture" @click="previewVoice">试听</Button>
            <Switch hide-label v-model="voiceEnabled" label="语音播报" :disabled="!capture" />
          </div>
        </div>
        <p v-if="voiceError || preferencesError" role="alert" class="capture-note">{{ voiceError || preferencesError }}</p>
        <section class="reminder-types" aria-label="提醒类型">
          <div v-for="[kind, { label, portrait, detail }] in reminderTypes" :key="kind" class="reminder-item">
            <div class="reminder-type">
              <img class="reminder-portrait" :src="iconBase + portrait" alt="" draggable="false">
              <span class="reminder-copy"><StatusBadge variant="raised" :tone="enabledReminders[kind] ? 'success' : 'neutral'">{{ label ?? kind }}</StatusBadge><small>{{ detail }}</small></span>
              <Switch hide-label v-model="enabledReminders[kind]" :label="`${label ?? kind}提醒`" :disabled="!capture" />
            </div>
            <ToolMultiPicker v-if="kind === '封妖'" v-model="selectedScenes" class="reminder-picker" label="封妖地图" :options="sceneNames" :disabled="!capture" />
          </div>
        </section>
        <Disclosure summary="使用说明" class="capture-detail">
          <p class="capture-note">优先选择游戏的独立聊天窗口。弹出聊天窗口后可刷新列表。离开页面后停止监听。</p>
        </Disclosure>
      </template>
      <template v-else>
        <div class="capture-row capture-line">
          <span>高概率区域</span><Switch hide-label v-model="highProbability" label="高概率区域" />
        </div>
        <div class="capture-row capture-line">
          <span>{{ t('fantasy.ghost.testMode') }}</span><Switch hide-label v-model="testEnabled" :label="t('fantasy.ghost.testMode')"
            :disabled="active || busy" @update:model-value="clearTest" />
        </div>
        <form v-if="testEnabled" class="ghost-test" @submit.prevent="runTest">
          <TextareaField v-model="testText" :label="t('fantasy.ghost.testText')" :rows="3" maxlength="16000" @update:model-value="clearTest" />
          <Button type="submit" size="sm" :disabled="active || busy || !testText.trim()">{{ t('fantasy.ghost.testRun') }}</Button>
          <p v-if="testError" class="capture-note" role="alert">{{ t('fantasy.ghost.testInvalid') }}</p>
        </form>
        <p class="capture-note">识别时请保持游戏任务栏可见。离开页面后停止识别。</p>
      </template>
    </ToolSection>
  </section>
</template>

<style scoped>
.window-recognition { display: grid; align-items: start; gap: 12px; overflow-wrap: anywhere; }
.capture-panel { --mh-tool-section-padding: 16px; --mh-tool-section-gap: 14px; }
.capture-panel :is(h2, h3, p, ol) { margin: 0; }
.capture-target {
  display: block;
  min-inline-size: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.capture-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: space-between; }
.capture-timing { display: flex; flex-wrap: wrap; column-gap: 12px; font-variant-numeric: tabular-nums; }
.capture-actions { display: flex; align-items: center; gap: 8px; }
.ghost-test { display: grid; justify-items: start; gap: 6px; }
.ghost-test > :first-child { justify-self: stretch; }
.capture-note, .capture-empty, .map-empty small { color: var(--zj-muted); font-size: 12px; }
.capture-empty { display: grid; place-items: center; min-block-size: clamp(240px, 50dvh, 480px); padding: 12px; text-align: center; }
.capture-line, .capture-detail, .reminder-types, .map-item + .map-item { padding-block-start: 10px; border-block-start: 1px solid var(--zj-border); }
.capture-detail-content { display: grid; gap: 8px; }
.reminder-summary { cursor: pointer; }
.reminder-entry details[open] > :not(summary) { margin-block-start: 8px; }
.transcript { padding: 8px; border-radius: 6px; background: color-mix(in srgb, var(--zj-ink) 7%, transparent); font-size: 12px; white-space: pre-wrap; max-block-size: 12rem; overflow: auto; scrollbar-width: none; }
.reminder-history { padding: 0; list-style: none; }
.reminder-entry, .reminder-type { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; gap: 8px; padding-block: 6px; }
.reminder-entry + .reminder-entry, .reminder-item + .reminder-item { border-block-start: 1px solid var(--zj-border); }
.reminder-type { grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; }
.reminder-copy { display: grid; justify-items: start; gap: 4px; min-inline-size: 0; }
.reminder-copy small { color: var(--zj-muted); font-size: 12px; }
.reminder-types { padding-block-start: 0; }
.reminder-picker { margin: 0 0 8px 40px; }
.reminder-portrait { inline-size: 32px; block-size: 32px; border-radius: 7px; background: color-mix(in srgb, var(--zj-ink) 8%, transparent); object-fit: contain; }
.reminder-summary { padding-block: 3px; }
.reminder-summary time { float: inline-end; color: var(--zj-muted); font-size: 12px; }
.reminder-place { display: block; margin-inline-start: 16px; font-size: 13px; }
.map-title, .map-legend { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.map-item { display: grid; gap: 8px; min-width: 0; }
.map-legend i { flex: none; inline-size: 12px; block-size: 10px; border-radius: 2px; border: 1px solid #b32c4a; background: #b32c4a55; }
.map-likely i { border-color: var(--mh-map-likely-edge, #fff0ab); background: var(--mh-map-likely-fill, #c444337a); }
.map-empty { display: grid; align-content: center; justify-items: center; gap: 6px; min-block-size: clamp(240px, 50dvh, 480px); padding: 12px; border-radius: 8px; text-align: center; }
@container recognition (min-width: 650px) {
  .window-recognition { grid-template-columns: minmax(0, 1fr) minmax(252px, 30%); }
}
</style>
