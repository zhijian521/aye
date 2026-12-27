<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, useTemplateRef } from 'vue'

import type { WindowCapture } from '../../../contracts/window-capture'
import { PlayIcon, SquareIcon } from '../../../ui/icons'
import { t } from '../../../localization'
import {
    Button,
    ConfirmDialog,
    Disclosure,
    PageHeading,
    SelectField,
    StatusBadge,
    Switch,
    TextareaField,
} from '../../../ui'
import ToolMultiPicker from '../tools/ToolMultiPicker.vue'
import ToolSection from '../tools/ToolSection.vue'
import RecognitionTranscript from './RecognitionTranscript.vue'
import TaskCoordinate from './TaskCoordinate.vue'
import { hasLikelyGhostRange } from './ghost-range'
import { readGhostTestMode } from './ghost-test-mode'
import { sceneNames } from './reminder-preferences'
import { matchLiveGhost, matchText, parseMatchInput } from './match'
import type { SourceLine } from './match'
import { useWindowRecognition, type WindowRecognitionState } from './window-recognition'

const { title, capture, scene, gameReminders } = defineProps<{
    title: string
    capture?: WindowCapture
    scene: 'announcement' | 'ghost'
    gameReminders: WindowRecognitionState
}>()
const emit = defineEmits<{ review: [lines: readonly SourceLine[]] }>()
const isGhost = scene === 'ghost'
const recognition = isGhost ? useWindowRecognition(capture, scene) : gameReminders
const {
    windows,
    options,
    selected,
    selectedLabel,
    target,
    message,
    busy,
    active,
    enabledReminders,
    selectedScenes,
    voiceEnabled,
    preferencesError,
    scan,
    history,
    list,
    start,
    stop,
} = recognition
const refreshButton = useTemplateRef<InstanceType<typeof Button>>('refreshButton')
const confirmSwitch = ref(false)
const switching = ref(false)
const reminderTypes = new Map([
    ['封妖', { portrait: 'reminder/reminder-fengyao.webp', detail: '按所选地图提醒封妖公告' }],
    ['妖王', { portrait: 'pet-portrait/pet-2087.webp', detail: '挖宝触发的妖王刷新' }],
    ['梦魇夜叉', { portrait: 'pet-portrait/pet-2107.webp', detail: '携宝龙龟刷新' }],
    ['衣冠古丘', { portrait: 'pet-portrait/pet-2076.webp', detail: '墓碑出现公告' }],
    ['星宿', { label: '二十八星宿', portrait: 'pet-portrait/pet-2061.webp', detail: '星宿现身公告' }],
    ['幼儿园', { label: '宝宝幼儿园', portrait: 'pet-portrait/pet-2041.webp', detail: '挖宝放出的宝宝及所在地图' }],
])
const iconBase = import.meta.env.BASE_URL + 'game/icons/'
const highProbability = ref(true)
const testEnabled = isGhost && readGhostTestMode()
const testText = ref('钟馗抓鬼：去建邺城（204，107）附近抓鬼。')
const testReport = shallowRef<ReturnType<typeof matchText>>()
const testError = ref(false)
const visibleTasks = computed(() => {
    const candidates = testReport.value?.candidates ?? (isGhost && scan.value ? matchLiveGhost(scan.value.lines) : [])
    return [...new Map(candidates.map((task) => [task.kind, task])).values()]
})
const hasLikelyRange = computed(
    () => highProbability.value && visibleTasks.value.some(({ position }) => position && hasLikelyGhostRange(position)),
)
const hasRange = computed(() => visibleTasks.value.some(({ position }) => position?.precision === 'range'))
const status = computed(() =>
    !capture
        ? scene === 'ghost'
            ? '浏览器预览里读不到屏幕'
            : '请在桌面应用中使用'
        : active.value
          ? scene === 'ghost'
              ? '识别中'
              : '监听中'
          : busy.value
            ? '请稍候'
            : '未开始',
)
const actionLabel = computed(() => {
    if (busy.value) return '取消等待'
    if (scene === 'ghost') return active.value ? '停止识别' : '开始识别'
    return active.value ? '停止监听' : '开始监听'
})
const timeText = (at: number) => new Date(at).toLocaleTimeString('zh-CN')
function clearTest() {
    testReport.value = undefined
    testError.value = false
}

function runTest() {
    if (!testEnabled || active.value || busy.value || !testText.value.trim()) return
    clearTest()
    try {
        testReport.value = matchText('ghost', parseMatchInput(testText.value))
    } catch {
        testError.value = true
    }
}

async function startGhost() {
    clearTest()
    await start()
}

function toggle() {
    if (active.value || busy.value) {
        void stop()
        void nextTick(() => refreshButton.value?.$el.focus())
        return
    }
    if (!isGhost) {
        void start()
        return
    }
    if (gameReminders.active.value || gameReminders.starting.value) {
        confirmSwitch.value = true
        return
    }
    void startGhost()
}

async function switchToGhost() {
    switching.value = true
    try {
        await gameReminders.stop(t('fantasy.capture.switched'))
        await startGhost()
    } finally {
        switching.value = false
        confirmSwitch.value = false
    }
}

onMounted(() => {
    if (!active.value && !busy.value && !windows.value.length && !message.value) void list()
})
</script>

<template>
    <PageHeading :title="title">
        <template #actions>
            <Button
                ref="refreshButton"
                size="sm"
                :disabled="!capture || active || busy"
                :aria-label="windows.length ? '刷新窗口列表' : '列出窗口'"
                @click="list()"
                >刷新</Button
            >
            <Button variant="primary" size="sm" :disabled="!selected && !busy" @click="toggle">
                <template #icon
                    ><component :is="active || busy ? SquareIcon : PlayIcon" class="zj-icon" aria-hidden="true"
                /></template>
                {{ actionLabel }}
            </Button>
        </template>
    </PageHeading>
    <ConfirmDialog
        v-if="isGhost"
        v-model:open="confirmSwitch"
        :busy="switching"
        :title="t('fantasy.capture.switchTitle')"
        :description="t('fantasy.capture.switchDescription')"
        :confirm-label="t('fantasy.capture.switchConfirm')"
        :cancel-label="t('common.cancel')"
        :close-label="t('common.closeDialog')"
        @confirm="switchToGhost"
    />
    <section aria-label="窗口监听" class="window-recognition">
        <ToolSection v-if="scene === 'ghost'" title="任务地图" variant="raised" class="capture-panel">
            <template v-if="hasRange || testReport" #actions>
                <div class="map-legend" aria-label="地图图例">
                    <StatusBadge v-if="testReport" variant="raised" tone="warning" role="status" dot>{{
                        t('fantasy.ghost.testResult')
                    }}</StatusBadge>
                    <StatusBadge v-if="hasRange" variant="raised"
                        ><template #icon><i aria-hidden="true"></i></template>官方 ±50</StatusBadge
                    >
                    <StatusBadge v-if="hasLikelyRange" variant="raised" class="map-likely"
                        ><template #icon><i aria-hidden="true"></i></template>高概率区域</StatusBadge
                    >
                </div>
            </template>
            <div v-for="task in visibleTasks" :key="task.kind" class="map-item">
                <div class="map-title">
                    <StatusBadge variant="raised">{{ task.kind }}</StatusBadge><span>{{
                        task.fields.find(({ label }) => label === '地图')?.value || '地图待确认'
                    }}</span>
                </div>
                <TaskCoordinate v-if="task.position" :position="task.position" :high-probability="highProbability" />
                <p v-if="task.uncertain.length" class="capture-note">{{ task.uncertain.join('；') }}</p>
            </div>
            <div v-if="!visibleTasks.length" class="map-empty">
                <p>{{ testReport ? t('fantasy.ghost.testEmpty') : active ? '等待识别任务栏' : '还没有读到任务' }}</p>
            </div>
            <RecognitionTranscript :recognition="recognition" />
        </ToolSection>
        <ToolSection v-else title="最近提醒" variant="raised" class="capture-panel">
            <ol v-if="history.length" class="reminder-history" aria-label="最近识别候选">
                <li
                    v-for="hit in history"
                    :key="hit.key"
                    class="reminder-entry"
                    :aria-label="`${hit.kind} · ${hit.summary}`"
                >
                    <img
                        class="reminder-portrait"
                        :src="iconBase + reminderTypes.get(hit.kind)!.portrait"
                        alt=""
                        draggable="false"
                    />
                    <details>
                        <summary class="reminder-summary">
                            <StatusBadge variant="raised">{{
                                reminderTypes.get(hit.kind)?.label ?? hit.kind
                            }}</StatusBadge>
                            <time :datetime="new Date(hit.at).toISOString()">{{ timeText(hit.at) }}</time>
                            <span class="reminder-place">{{ hit.summary || '查看公告' }}</span>
                        </summary>
                        <p class="transcript">{{ hit.lines.map(({ text }) => text).join('\n') }}</p>
                        <Button size="sm" @click="emit('review', hit.lines)">查看原文与候选</Button>
                    </details>
                </li>
            </ol>
            <p v-else class="capture-empty">{{ active ? '等待匹配的系统公告' : '暂无提醒' }}</p>
            <RecognitionTranscript :recognition="recognition" />
        </ToolSection>

        <ToolSection class="capture-panel" :title="scene === 'ghost' ? '识别设置' : '监听设置'" variant="raised">
            <SelectField
                v-model="selected"
                truncate
                :title="selectedLabel"
                :label="scene === 'ghost' ? '监听窗口' : '目标窗口'"
                :options="options"
                :placeholder="scene === 'ghost' ? '请选择游戏窗口' : '请选择独立聊天窗口'"
                :disabled="!windows.length || active || busy"
                :description="scene === 'announcement' ? '请先在游戏中弹出独立聊天窗口' : undefined"
            />
            <div class="capture-row">
                <StatusBadge
                    variant="raised"
                    :tone="active ? 'success' : busy ? 'pending' : 'neutral'"
                    role="status"
                    dot
                    >{{ status }}</StatusBadge
                >
            </div>
            <p v-if="message && capture" class="capture-note" role="status">{{ message }}</p>
            <small v-if="active" class="capture-note capture-target" :title="target">目标：{{ target }}</small>

            <template v-if="scene === 'announcement'">
                <div class="capture-row capture-line">
                    <span>语音播报</span>
                    <Switch hide-label v-model="voiceEnabled" label="语音播报" :disabled="!capture" />
                </div>
                <p v-if="preferencesError" role="alert" class="capture-note">{{ preferencesError }}</p>
                <section class="reminder-types" aria-label="提醒类型">
                    <div v-for="[kind, { label, portrait, detail }] in reminderTypes" :key="kind" class="reminder-item">
                        <div class="reminder-type">
                            <img class="reminder-portrait" :src="iconBase + portrait" alt="" draggable="false" />
                            <span class="reminder-copy"
                                ><StatusBadge variant="raised" :tone="enabledReminders[kind] ? 'success' : 'neutral'">{{
                                    label ?? kind
                                }}</StatusBadge
                                ><small>{{ detail }}</small></span
                            >
                            <Switch
                                hide-label
                                v-model="enabledReminders[kind]"
                                :label="`${label ?? kind}提醒`"
                                :disabled="!capture"
                            />
                        </div>
                        <ToolMultiPicker
                            v-if="kind === '封妖'"
                            v-model="selectedScenes"
                            class="reminder-picker"
                            label="封妖地图"
                            :options="sceneNames"
                            :disabled="!capture"
                        />
                    </div>
                </section>
                <Disclosure summary="使用说明" class="capture-detail">
                    <p class="capture-note">{{ t('fantasy.capture.windowHelp') }}</p>
                </Disclosure>
            </template>
            <template v-else>
                <div class="capture-row capture-line">
                    <span>高概率区域</span><Switch hide-label v-model="highProbability" label="高概率区域" />
                </div>
                <form v-if="testEnabled && !active" class="ghost-test capture-line" @submit.prevent="runTest">
                    <TextareaField
                        v-model="testText"
                        :label="t('fantasy.ghost.testText')"
                        :rows="3"
                        maxlength="16000"
                        @update:model-value="clearTest"
                    />
                    <Button type="submit" size="sm" :disabled="busy || !testText.trim()">{{
                        t('fantasy.ghost.testRun')
                    }}</Button>
                    <p v-if="testError" class="capture-note" role="alert">{{ t('fantasy.ghost.testInvalid') }}</p>
                </form>
                <p class="capture-note">识别时请保持游戏任务栏可见。离开梦幻助手或关闭此页面后停止识别。</p>
            </template>
        </ToolSection>
    </section>
</template>

<style scoped>
.window-recognition {
    display: grid;
    align-items: start;
    gap: 12px;
    overflow-wrap: anywhere;
}
.capture-panel :is(h2, h3, p, ol) {
    margin: 0;
}
.capture-target {
    display: block;
    min-inline-size: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
}
.capture-row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
}
.ghost-test {
    display: grid;
    justify-items: start;
    gap: 6px;
}
.ghost-test > :first-child {
    justify-self: stretch;
}
.capture-note,
.capture-empty,
.map-empty small {
    color: var(--zj-muted);
    font-size: var(--zj-text-caption, 12px);
}
.capture-empty {
    display: grid;
    place-items: center;
    min-block-size: clamp(240px, 50dvh, 480px);
    padding: 12px;
    text-align: center;
}
.capture-line,
.capture-detail,
.reminder-types,
.map-item + .map-item {
    padding-block-start: 10px;
    border-block-start: 1px solid var(--zj-border);
}
.reminder-summary {
    cursor: pointer;
}
.reminder-entry details[open] > :not(summary) {
    margin-block-start: 8px;
}
.transcript {
    padding: 8px;
    border-radius: 6px;
    background: color-mix(in srgb, var(--zj-ink) 7%, transparent);
    font-size: var(--zj-text-caption, 12px);
    white-space: pre-wrap;
    max-block-size: 12rem;
    overflow: auto;
    scrollbar-width: none;
}
.reminder-history {
    padding: 0;
    list-style: none;
}
.reminder-entry,
.reminder-type {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: start;
    gap: 8px;
    padding-block: 6px;
}
.reminder-entry + .reminder-entry,
.reminder-item + .reminder-item {
    border-block-start: 1px solid var(--zj-border);
}
.reminder-type {
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
}
.reminder-copy {
    display: grid;
    justify-items: start;
    gap: 4px;
    min-inline-size: 0;
}
.reminder-copy small {
    color: var(--zj-muted);
    font-size: var(--zj-text-caption, 12px);
}
.reminder-types {
    padding-block-start: 0;
}
.reminder-picker {
    margin: 0 0 8px 40px;
}
.reminder-portrait {
    inline-size: 32px;
    block-size: 32px;
    border-radius: 7px;
    background: color-mix(in srgb, var(--zj-ink) 8%, transparent);
    object-fit: contain;
}
.reminder-summary {
    padding-block: 3px;
}
.reminder-summary time {
    float: inline-end;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption, 12px);
}
.reminder-place {
    display: block;
    margin-inline-start: 16px;
    font-size: var(--zj-text-control, 13px);
}
.map-title,
.map-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
}
.map-item {
    display: grid;
    gap: 8px;
    min-width: 0;
}
.map-legend i {
    flex: none;
    inline-size: 12px;
    block-size: 10px;
    border-radius: 2px;
    border: 1px solid var(--mh-map-legend-edge);
    background: var(--mh-map-range-fill);
}
.map-likely i {
    border-color: var(--mh-map-likely-edge, #fff0ab);
    background: var(--mh-map-likely-fill, #c444337a);
}
.map-empty {
    display: grid;
    align-content: center;
    justify-items: center;
    gap: 6px;
    min-block-size: clamp(240px, 50dvh, 480px);
    padding: 12px;
    border-radius: 8px;
    text-align: center;
}
@container recognition (min-width: 650px) {
    .window-recognition {
        grid-template-columns: minmax(0, 1fr) minmax(252px, 30%);
    }
}
</style>
