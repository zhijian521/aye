import { t } from '../../../localization'
import { computed, ref, shallowRef } from 'vue'

export const alarmStorageKey = 'aye.fantasy.alarms.v1'
export const alarmVoiceKey = 'aye.fantasy.alarm-voice.v1'
const minuteMs = 60_000
const maxAlarms = 100
const intervals = { once: 0, daily: 86_400_000, weekly: 604_800_000 }
export type Repeat = keyof typeof intervals
export interface Alarm { id: string; name: string; at: number; repeat: Repeat; enabled: boolean; source?: string }

function valid(alarm: unknown): alarm is Alarm {
  if (!alarm || typeof alarm !== 'object') return false
  const item = alarm as Partial<Alarm>
  return typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 80
    && typeof item.name === 'string' && item.name.trim().length > 0 && item.name.length <= 80
    && typeof item.at === 'number' && Number.isSafeInteger(item.at) && item.at >= 0 && item.at < 253_402_300_800_000
    && typeof item.repeat === 'string' && Object.hasOwn(intervals, item.repeat) && typeof item.enabled === 'boolean'
    && (item.source === undefined || (typeof item.source === 'string' && item.source.length <= 100))
}

export function parseAlarms(saved: unknown): Alarm[] {
  if (!Array.isArray(saved) || saved.length > maxAlarms || !saved.every(valid)
    || new Set(saved.map(({ id }) => id)).size !== saved.length) throw new Error('invalid-backup')
  return saved.map(({ id, name, at, repeat, enabled, source }) => ({ id, name, at, repeat, enabled, source }))
}

export function speakAssistantText(text: string) {
  if (!('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) return false
  const announcement = new SpeechSynthesisUtterance(text.slice(0, 160))
  announcement.lang = 'zh-CN'
  window.speechSynthesis.speak(announcement)
  return true
}

export function createAlarms() {
  const voiceEnabled = ref(false)
  try { voiceEnabled.value = localStorage.getItem(alarmVoiceKey) === 'true' } catch { /* 默认静音。 */ }
  const errorKey = ref<'fantasy.alarms.readError' | 'fantasy.alarms.writeError'>()
  const error = computed(() => errorKey.value ? t(errorKey.value) : '')
  const notice = shallowRef<string[]>([])
  const now = ref(Date.now())
  const records = shallowRef<Alarm[]>([])
  try {
    records.value = parseAlarms(JSON.parse(localStorage.getItem(alarmStorageKey) ?? '[]'))
  } catch {
    errorKey.value = 'fantasy.alarms.readError'
  }
  let canWrite = !errorKey.value
  let restorePending = false

  async function restorePreferences(saved: Alarm[], voice: boolean, write: () => Promise<void>) {
    if (restorePending) throw new Error('storage-unavailable')
    restorePending = true
    try {
      await write()
      records.value = saved
      voiceEnabled.value = voice
      notice.value = []
      canWrite = true
      errorKey.value = undefined
    } finally {
      restorePending = false
    }
  }

  function persist(next: Alarm[]) {
    if (!canWrite || restorePending) return false
    try {
      localStorage.setItem(alarmStorageKey, JSON.stringify(next))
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
    if (alarm.source && records.value.some(({ id, source }) => id !== alarm.id && source === alarm.source)) return false
    const next = [...records.value.filter(({ id }) => id !== alarm.id), alarm]
    if (next.length > maxAlarms) return false
    return persist(next)
  }


  function setVoice(enabled: boolean) {
    if (restorePending) return false
    try {
      localStorage.setItem(alarmVoiceKey, String(enabled))
      voiceEnabled.value = enabled
      return true
    } catch { return false }
  }

  function tick() {
    now.value = Date.now()
    if (restorePending) return
    const due = records.value.filter(({ enabled, at }) => enabled && at <= now.value)
    if (!due.length) return
    const recent = due.filter(({ at, repeat }) => (now.value - at) % (intervals[repeat] || Infinity) < minuteMs)
    const next = records.value.map((alarm) => {
      if (!due.includes(alarm)) return alarm
      const period = intervals[alarm.repeat]
      return period ? { ...alarm, at: alarm.at + (Math.floor((now.value - alarm.at) / period) + 1) * period } : { ...alarm, enabled: false }
    })
    // 先保存下一次到期时间，再发提醒，以免重启重播同一条。
    if (!persist(next) || !recent.length) return
    notice.value = recent.map(({ name }) => name)
    if (voiceEnabled.value) speakAssistantText(`闹钟：${notice.value.join('、')}`)
  }

  return { records, now, notice, error, save, tick, voiceEnabled, setVoice, restorePreferences,
    voicePreview: () => speakAssistantText('梦幻助手闹钟语音已开启。'),
    remove: (id: string) => persist(records.value.filter((alarm) => alarm.id !== id)) }
}

export type Alarms = ReturnType<typeof createAlarms>
