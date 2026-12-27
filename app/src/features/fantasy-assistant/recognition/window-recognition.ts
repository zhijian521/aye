import { deviceReady, readDevice, writeDevice } from '../tools/device-preferences'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'

import type { CaptureOffer, WindowCapture } from '../../../contracts/window-capture'
import { t } from '../../../localization'
import { speakAssistantText } from '../tools/alarms'
import type { SourceLine } from './match'
import { defaultReminders, reminderKey, reminderPreferences } from './reminder-preferences'

type RecognitionScene = 'announcement' | 'ghost'
interface Hit {
    key: string
    at: number
    kind: string
    summary: string
    lines: readonly SourceLine[]
}

export function useWindowRecognition(capture: WindowCapture | undefined, scene: RecognitionScene) {
    const busyRetryMs = 40
    const timeoutMs = 18_000
    const maxHistory = 3
    const errors: Record<string, string> = {
        'capture-target-gone': '目标窗口已关闭、隐藏或更名。请刷新窗口列表后重新选择。',
        'capture-minimized': '目标窗口已最小化。请从任务栏还原后再开始。',
        'capture-unavailable': '捕获不到窗口画面。请恢复窗口后重试。',
        'capture-stopped': '监听会话已结束。',
        'image-too-large': '窗口尺寸超过 OCR 上限，请缩小窗口后重试。',
        unsupported: '当前系统不支持选择和读取窗口。',
        busy: '另一张截图正在处理，请稍后重试。',
    }
    const windows = shallowRef<CaptureOffer[]>([])
    const options = computed(() =>
        windows.value.map(({ id, title }) => ({ value: String(id), label: `${title} · #${id}` })),
    )
    const selected = ref('')
    const selectedLabel = computed(() => options.value.find(({ value }) => value === selected.value)?.label)
    const target = ref('')
    const message = ref('')
    const busy = ref(false)
    const active = ref(false)
    const reminderLabels = {
        fengyao: '封妖',
        yaowang: '妖王',
        yecha: '梦魇夜叉',
        yiguan: '衣冠古丘',
        stars: '星宿',
        nursery: '幼儿园',
    }
    const enabledReminders = ref<Record<string, boolean>>({ ...defaultReminders })
    const selectedScenes = ref<string[]>([])
    const voiceEnabled = ref(false)
    const preferencesError = ref('')
    function loadPreferences() {
        try {
            const saved = reminderPreferences(JSON.parse(readDevice(reminderKey) ?? 'null'))
            voiceEnabled.value = saved.voice
            enabledReminders.value = saved.enabled
            selectedScenes.value = saved.scenes
        } catch {
            preferencesError.value = '无法读取提醒设置。'
        }
    }
    if (scene === 'announcement') {
        const ready = deviceReady()
        if (ready)
            void ready.then(loadPreferences, () => {
                preferencesError.value = '无法读取提醒设置。'
            })
        else loadPreferences()
        watch(
            [enabledReminders, selectedScenes, voiceEnabled],
            () => {
                try {
                    void writeDevice(
                        reminderKey,
                        JSON.stringify({
                            enabled: enabledReminders.value,
                            scenes: selectedScenes.value,
                            voice: voiceEnabled.value,
                        }),
                    )?.catch(() => {
                        preferencesError.value = '无法保存提醒设置。'
                    })
                    preferencesError.value = ''
                } catch {
                    preferencesError.value = '无法保存提醒设置。'
                }
            },
            { deep: true },
        )
    }
    const starting = ref(false)
    const failure = ref('')
    const scan = shallowRef<{ at: number; lines: readonly SourceLine[] }>()
    const timing = shallowRef<{ completed: number; duration: number; interval?: number }>()
    const history = shallowRef<Hit[]>([])
    const notice = shallowRef<Hit>()
    function dismissNotice() {
        notice.value = undefined
    }
    let startPending: Promise<number | undefined> | undefined
    let releasePending: Promise<void> | undefined

    let session: number | undefined
    let generation = 0
    let retry: ReturnType<typeof setTimeout> | undefined
    let timeout: ReturnType<typeof setTimeout> | undefined

    function explain(error: unknown) {
        if (error === 'vulkan-unavailable') return t('fantasy.ocr.vulkanUnavailable')
        return typeof error === 'string' && errors[error] ? errors[error] : '窗口识别失败，请刷新窗口列表后重试。'
    }

    async function list(preferredTitle?: string) {
        if (!capture || active.value || busy.value) return
        const token = ++generation
        busy.value = true
        timeout = setTimeout(() => stop('窗口列表超时。'), timeoutMs)
        selected.value = ''
        try {
            const result = await capture.list()
            if (token !== generation) return
            windows.value = result
            const chat = result.find(
                ({ title }) =>
                    title.trim() === '聊天窗口' || (/聊天窗口|独立聊天/.test(title) && /梦幻西游|mhtab/i.test(title)),
            )
            const game = result.find(
                ({ title }) => /^梦幻西游\s*ONLINE/i.test(title) && !/独立聊天|聊天窗口/.test(title),
            )
            const recommended =
                result.find(({ title }) => title === preferredTitle) ??
                (scene === 'announcement' ? (chat ?? game) : game)
            failure.value = ''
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
        releasePending = capture?.stop(id).catch(() => {})
        return releasePending
    }

    function stop(reason = scene === 'ghost' ? '识别已停止。' : '监听已停止。', failed = false) {
        generation++
        clearTimeout(retry)
        clearTimeout(timeout)
        active.value = false
        busy.value = false
        starting.value = false
        const old = session
        session = undefined
        if (old !== undefined) {
            selected.value = ''
            windows.value = []
            void release(old)
        }
        if (scene === 'ghost') scan.value = undefined
        message.value = reason
        failure.value = failed ? reason : ''
        return (
            startPending?.then(
                () => {},
                () => {},
            ) ?? releasePending
        )
    }

    async function start() {
        const offer = windows.value.find(({ id }) => String(id) === selected.value)
        if (!capture || !offer || busy.value || active.value) return
        const previousGeneration = generation
        await releasePending
        if (previousGeneration !== generation || startPending || String(offer.id) !== selected.value) return
        const token = ++generation
        busy.value = true
        starting.value = true
        failure.value = ''
        target.value = offer.title
        message.value = '正在启用所选窗口…'
        timeout = setTimeout(() => stop('启动超时，已停止等待。', true), timeoutMs)
        try {
            const id = await (startPending = capture.start(offer.id).then(async (id) => {
                if (token !== generation) {
                    await release(id)
                    return
                }
                return id
            }))
            if (id === undefined) return
            if (token !== generation) {
                await release(id)
                return
            }
            clearTimeout(timeout)
            history.value = []
            scan.value = undefined
            timing.value = undefined
            session = id
            busy.value = false
            starting.value = false
            active.value = true
            void sample(token, id)
        } catch (error) {
            if (token === generation) void stop(explain(error), true)
        } finally {
            startPending = undefined
        }
    }

    async function sample(token: number, id: number) {
        if (!capture) return
        const started = performance.now()
        let wasBusy = false
        timeout = setTimeout(() => stop('窗口识别超时，已停止接收结果。', true), timeoutMs)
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

            scan.value = { at, lines: frame.lines }
            if (scene === 'ghost') return
            const fresh: Hit[] = []
            for (const hit of frame.announcements ?? []) {
                const kind = reminderLabels[hit.kind]
                if (!enabledReminders.value[kind]) continue
                if (kind === '封妖' && selectedScenes.value.length && !selectedScenes.value.includes(hit.scene))
                    continue
                fresh.push({
                    key: hit.id,
                    at: hit.at,
                    kind,
                    summary: [hit.scene, hit.coordinates].filter(Boolean).join(' · '),
                    lines: [{ id: hit.id, text: hit.text }],
                })
            }
            if (fresh.length) {
                if (voiceEnabled.value) {
                    for (const hit of fresh) {
                        speakAssistantText(`${hit.kind}，${hit.summary}`)
                    }
                }
                history.value = [...fresh.reverse(), ...history.value].slice(0, maxHistory)
                notice.value = fresh.at(-1)
            }
        } catch (error) {
            if (token !== generation) return
            if (error !== 'busy') {
                void stop(explain(error), true)
                return
            }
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

    onScopeDispose(() => {
        void stop()
    })

    return {
        windows,
        options,
        selected,
        selectedLabel,
        target,
        message,
        busy,
        starting,
        active,
        failure,
        enabledReminders,
        selectedScenes,
        voiceEnabled,
        preferencesError,
        scan,
        timing,
        history,
        notice,
        list,
        start,
        stop,
        loadPreferences,
        dismissNotice,
    }
}

export type WindowRecognitionState = ReturnType<typeof useWindowRecognition>
