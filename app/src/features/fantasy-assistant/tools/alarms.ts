import type { ActivityReminder } from '../../../shared/reminders'
import type { Workspace } from '../../../shared/workspace'
import { alarmStorageKey, alarmVoiceKey, configureDevice, readDevice, writeDevice } from './device-preferences'
import { t } from '../../../localization'
import { computed, ref, shallowRef } from 'vue'
import { chinaMoment } from './calendar'

export { alarmStorageKey, alarmVoiceKey }

const maxAlarms = 100
const timeLimit = chinaMoment('9999-12-31', '23:59')
function isAlarmTime(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= timeLimit
}

function validActivity(value: unknown): value is ActivityReminder {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false
    const row = value as Partial<ActivityReminder>
    return (
        typeof row.id === 'string' &&
        !!row.id &&
        row.id.length <= 80 &&
        typeof row.source === 'string' &&
        !!row.source.trim() &&
        row.source.length <= 100 &&
        !row.source.includes('\0') &&
        typeof row.name === 'string' &&
        row.name.length <= 80 &&
        typeof row.enabled === 'boolean' &&
        row.repeat === 'once' &&
        Array.isArray(row.weekdays) &&
        row.weekdays.length === 0 &&
        typeof row.date === 'string' &&
        typeof row.time === 'string' &&
        isAlarmTime(row.at) &&
        row.at === chinaMoment(row.date, row.time) &&
        (row.lead === undefined || (Number.isInteger(row.lead) && row.lead >= 0 && row.lead <= 60)) &&
        (row.later === undefined || isAlarmTime(row.later))
    )
}

export function parseAlarms(saved: unknown): ActivityReminder[] {
    if (!Array.isArray(saved) || saved.length > maxAlarms) throw new Error('invalid-backup')
    const ids = new Set<string>()
    const sources = new Set<string>()
    return saved.map((row) => {
        if (!validActivity(row) || ids.has(row.id) || sources.has(row.source)) throw new Error('invalid-backup')
        ids.add(row.id)
        sources.add(row.source)
        return row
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
    const records = shallowRef<ActivityReminder[]>([])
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
    let writing = false

    async function restorePreferences(saved: ActivityReminder[], voice: boolean, write: () => Promise<void>) {
        if (writing) throw new Error('storage-unavailable')
        writing = true
        try {
            await write()
            records.value = saved
            voiceEnabled.value = voice
            canWrite = true
            errorKey.value = undefined
        } finally {
            writing = false
        }
    }

    async function save(alarm: ActivityReminder) {
        if (!validActivity(alarm) || (alarm.enabled && alarm.at <= Date.now())) return false
        if (records.value.some(({ id, source }) => id !== alarm.id && source === alarm.source)) return false
        const next = [...records.value.filter(({ id }) => id !== alarm.id), alarm]
        if (next.length > maxAlarms) return false
        try {
            await replace(records.value, next)
            return true
        } catch {
            if (canWrite) errorKey.value = 'fantasy.alarms.writeError'
            return false
        }
    }

    async function setVoice(enabled: boolean) {
        if (writing) return false
        writing = true
        try {
            await writeDevice(alarmVoiceKey, String(enabled))
            voiceEnabled.value = enabled
            return true
        } catch {
            return false
        } finally {
            writing = false
        }
    }

    async function replace(entries: ActivityReminder[], next: ActivityReminder[]) {
        if (!canWrite || writing || records.value !== entries) throw new Error('data-changed')
        writing = true
        try {
            await writeDevice(alarmStorageKey, JSON.stringify(next))
            records.value = next
            errorKey.value = undefined
        } finally {
            writing = false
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
        setVoice,
        restorePreferences,
        voicePreview: () => speakAssistantText('梦幻助手闹钟语音已开启。'),
    }
}

export type Alarms = ReturnType<typeof createAlarms>
