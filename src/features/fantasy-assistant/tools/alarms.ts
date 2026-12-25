import type { Workspace } from '../../../shared/workspace'
import { alarmStorageKey, alarmVoiceKey, configureDevice, readDevice, writeDevice } from './device-preferences'
import { t } from '../../../localization'
import { computed, ref, shallowRef } from 'vue'
import { chinaDay, chinaMoment, chinaWeekday } from './calendar'

export { alarmStorageKey, alarmVoiceKey }

const minuteMs = 60_000
const maxAlarms = 100
const timeLimit = chinaMoment('9999-12-31', '23:59')
export const alarmRepeats = ['daily', 'hourly', 'weekly', 'once'] as const
const beijingTime = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
})

export type Repeat = (typeof alarmRepeats)[number]

export interface Alarm {
    id: string
    name: string
    at: number
    time: string
    date: string
    weekdays: number[]
    repeat: Repeat
    enabled: boolean
    source?: string
    lead?: number
    later?: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value)
}

function isTime(value: unknown): value is string {
    return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
}

function isDay(value: unknown): value is string {
    return typeof value === 'string' && Number.isFinite(chinaMoment(value, '00:00'))
}

function isAlarmTime(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= timeLimit
}

function valid(alarm: Alarm) {
    if (
        !alarm.id ||
        alarm.id.length > 80 ||
        alarm.name.length > 80 ||
        !isAlarmTime(alarm.at) ||
        alarm.at % minuteMs !== 0 ||
        !isTime(alarm.time) ||
        !alarmRepeats.includes(alarm.repeat) ||
        typeof alarm.enabled !== 'boolean' ||
        (alarm.source !== undefined && (alarm.source.length > 100 || alarm.source.includes('\0')))
    )
        return false
    if (alarm.repeat === 'once' && (!isDay(alarm.date) || alarm.at !== chinaMoment(alarm.date, alarm.time)))
        return false
    if (alarm.repeat !== 'once' && alarm.date !== '') return false
    if (alarm.repeat === 'weekly') {
        return (
            alarm.weekdays.length > 0 &&
            alarm.weekdays.every((day) => Number.isInteger(day) && day >= 0 && day <= 6) &&
            new Set(alarm.weekdays).size === alarm.weekdays.length &&
            alarm.weekdays.includes(chinaWeekday(chinaDay(alarm.at))) &&
            alarm.at === chinaMoment(chinaDay(alarm.at), alarm.time)
        )
    }
    if (alarm.weekdays.length !== 0) return false
    if (alarm.repeat === 'hourly') {
        return alarm.time.startsWith('00:') && beijingTime.format(alarm.at).slice(-2) === alarm.time.slice(-2)
    }
    return alarm.at === chinaMoment(chinaDay(alarm.at), alarm.time)
}

function normalizeAlarm(value: unknown): Alarm | null {
    if (
        !isRecord(value) ||
        typeof value.id !== 'string' ||
        typeof value.name !== 'string' ||
        !isAlarmTime(value.at) ||
        typeof value.enabled !== 'boolean' ||
        (value.source !== undefined && typeof value.source !== 'string')
    )
        return null

    const repeat = alarmRepeats.find((option) => option === value.repeat)
    if (!repeat) return null
    const { at, time, date, weekdays } = value
    if (typeof time !== 'string' || typeof date !== 'string' || !Array.isArray(weekdays)) return null
    const alarm: Alarm = {
        id: value.id,
        name: value.name,
        at,
        time,
        date,
        weekdays,
        repeat,
        enabled: value.enabled,
        ...(typeof value.lead === 'number' && Number.isInteger(value.lead) && value.lead >= 0 && value.lead <= 60
            ? { lead: value.lead }
            : {}),
        ...(isAlarmTime(value.later) ? { later: value.later } : {}),
        ...(typeof value.source === 'string' ? { source: value.source } : {}),
    }
    return valid(alarm) ? alarm : null
}

export function parseAlarms(saved: unknown): Alarm[] {
    if (!Array.isArray(saved) || saved.length > maxAlarms) throw new Error('invalid-backup')
    const ids = new Set<string>()
    return saved.map((value) => {
        const alarm = normalizeAlarm(value)
        if (!alarm || ids.has(alarm.id)) throw new Error('invalid-backup')
        ids.add(alarm.id)
        return alarm
    })
}

export function speakAssistantText(text: string) {
    if (!('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) return false
    const announcement = new SpeechSynthesisUtterance(text.slice(0, 160))
    announcement.lang = 'zh-CN'
    window.speechSynthesis.speak(announcement)
    return true
}

export function createAlarms(workspace?: Workspace) {
    const ready = configureDevice(workspace)
    const voiceEnabled = ref(false)
    const errorKey = ref<'fantasy.alarms.readError' | 'fantasy.alarms.writeError'>()
    const error = computed(() => (errorKey.value ? t(errorKey.value) : ''))
    const now = ref(Date.now())
    const records = shallowRef<Alarm[]>([])
    let canWrite = false
    function initialize() {
        try {
            voiceEnabled.value = readDevice(alarmVoiceKey) === 'true'
            records.value = parseAlarms(JSON.parse(readDevice(alarmStorageKey) ?? '[]'))
            canWrite = true
        } catch {
            errorKey.value = 'fantasy.alarms.readError'
        }
    }
    if (ready)
        void ready.then(
            () => {
                initialize()
            },
            () => {
                errorKey.value = 'fantasy.alarms.readError'
            },
        )
    else initialize()
    let restorePending = false

    async function restorePreferences(saved: Alarm[], voice: boolean, write: () => Promise<void>) {
        if (restorePending) throw new Error('storage-unavailable')
        restorePending = true
        try {
            await write()
            records.value = saved
            voiceEnabled.value = voice
            canWrite = true
            errorKey.value = undefined
        } finally {
            restorePending = false
        }
    }

    function persist(next: Alarm[]) {
        if (!canWrite || restorePending) return false
        try {
            void writeDevice(alarmStorageKey, JSON.stringify(next))?.catch(() => {
                errorKey.value = 'fantasy.alarms.writeError'
            })
            records.value = next
            errorKey.value = undefined
            return true
        } catch {
            errorKey.value = 'fantasy.alarms.writeError'
            return false
        }
    }

    function save(alarm: Alarm) {
        if (!valid(alarm) || (alarm.enabled && alarm.at <= Date.now())) return false
        if (alarm.source && records.value.some(({ id, source }) => id !== alarm.id && source === alarm.source))
            return false
        const next = [...records.value.filter(({ id }) => id !== alarm.id), alarm]
        if (next.length > maxAlarms) return false
        return persist(next)
    }

    async function inheritVoice() {
        await ready
        if (readDevice(alarmVoiceKey) !== null) return
        if (restorePending) throw new Error('storage-unavailable')
        await writeDevice(alarmVoiceKey, 'true')
        voiceEnabled.value = readDevice(alarmVoiceKey) === 'true'
    }

    function setVoice(enabled: boolean) {
        if (restorePending) return false
        try {
            void writeDevice(alarmVoiceKey, String(enabled))?.catch(() => {
                errorKey.value = 'fantasy.alarms.writeError'
            })
            voiceEnabled.value = enabled
            return true
        } catch {
            return false
        }
    }

    // 工作台先在同一空间保存旧版个人闹钟，再从设备记录移除。写入失败可按 ID 重试。
    async function replace(entries: Alarm[], next: Alarm[]) {
        if (!canWrite || restorePending || records.value !== entries) throw new Error('data-changed')
        restorePending = true
        try {
            await writeDevice(alarmStorageKey, JSON.stringify(next))
            records.value = next
            errorKey.value = undefined
        } finally {
            restorePending = false
        }
    }

    return {
        ready: ready ?? Promise.resolve(),
        records,
        now,
        replace,
        error,
        save,
        voiceEnabled,
        inheritVoice,
        setVoice,
        restorePreferences,
        voicePreview: () => speakAssistantText('梦幻助手闹钟语音已开启。'),
        remove: (id: string) => persist(records.value.filter((alarm) => alarm.id !== id)),
    }
}

export type Alarms = ReturnType<typeof createAlarms>
