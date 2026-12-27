import { moduleStorage, type Workspace } from '../../../shared/workspace'
import { reminderKey } from '../recognition/reminder-preferences'

export const alarmStorageKey = 'aye.fantasy.alarms.v1'
export const alarmVoiceKey = 'aye.fantasy.alarm-voice.v1'
const names = { [alarmStorageKey]: 'alarms', [alarmVoiceKey]: 'voice', [reminderKey]: 'reminders' } as const
type Key = keyof typeof names
type Data = Partial<Record<(typeof names)[Key], string>>
let storage: ReturnType<typeof moduleStorage<Data>> | undefined
let cached: Data | undefined
let pending: Promise<void> | undefined

export function configureDevice(workspace?: Workspace) {
    cached = undefined
    storage = workspace && moduleStorage<Data>(workspace, 'alarms', () => ({}))
    pending = storage?.((data) => {
        cached = data
    })
    return pending
}
export function deviceReady() {
    return pending
}
export function readDevice(key: Key) {
    if (!storage) return localStorage.getItem(key)
    if (!cached) throw new Error('storage-unavailable')
    return cached[names[key]] ?? null
}
export function writeDevice(key: Key, value: string | null) {
    if (!storage) {
        if (value === null) localStorage.removeItem(key)
        else localStorage.setItem(key, value)
        return
    }
    if (!cached) throw new Error('storage-unavailable')
    const name = names[key]
    const old = cached[name]
    if (value === null) delete cached[name]
    else cached[name] = value
    const save = storage((data, commit) => {
        if (value === null) delete data[name]
        else data[name] = value
        commit(data)
    })
    const result = save.catch((cause) => {
        if (cached && (cached[name] ?? null) === value) cached[name] = old
        throw cause
    })
    // 当前写入仍需向调用者报告错误。回滚后的缓存可用于下一次读取和备份。
    pending = result.catch(() => {})
    return result
}
