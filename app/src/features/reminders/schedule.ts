import type { ReminderRule } from '../../contracts/reminders'
import type { ReminderSource } from '../../shared/reminders'
import { localDate, localTimestamp, offsetDay as shift, validDay } from '../../shared/calendar-date'

export { shift, validDay }
export const minute = 60_000
export const grace = 5 * minute
export const pad = (n: number) => String(n).padStart(2, '0')
const beijingTime = (at: number) => new Date(at + 8 * 60 * minute).toISOString()
export function dateOf(at: number, zone: ReminderRule['zone'] = 'local') {
    return zone === 'beijing' ? beijingTime(at).slice(0, 10) : localDate(new Date(at))
}
export function clock(at: number, zone: ReminderRule['zone'] = 'local') {
    if (zone === 'beijing') return beijingTime(at).slice(11, 16)
    const date = new Date(at)
    return pad(date.getHours()) + ':' + pad(date.getMinutes())
}
export function reminderTime(day: string, time: string, zone: ReminderRule['zone']) {
    return zone === 'beijing' ? Date.parse(day + 'T' + time + '+08:00') : localTimestamp(day, time)
}
export const validTime = (time: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(time)

export function validRule(r: ReminderRule) {
    return (
        r &&
        typeof r.id === 'string' &&
        !!r.id &&
        r.id.length <= 100 &&
        typeof r.name === 'string' &&
        r.name.length <= 80 &&
        typeof r.target === 'string' &&
        r.target.length <= 100 &&
        ['alarm', 'task', 'habit'].includes(r.kind) &&
        (r.kind === 'alarm' ? !r.target : !!r.target && !r.name && r.zone === 'local' && !r.lead) &&
        (r.kind !== 'task' || r.repeat === 'once') &&
        (r.kind !== 'habit' || r.repeat === 'daily') &&
        typeof r.enabled === 'boolean' &&
        Number.isSafeInteger(r.start) &&
        r.start >= 0 &&
        r.start < 253402300800000 &&
        ['local', 'beijing'].includes(r.zone) &&
        Number.isInteger(r.lead) &&
        r.lead >= 0 &&
        r.lead <= 60 &&
        typeof r.time === 'string' &&
        validTime(r.time) &&
        ['once', 'hourly', 'daily', 'weekly'].includes(r.repeat) &&
        typeof r.date === 'string' &&
        (r.kind === 'task'
            ? r.date === '' || validDay(r.date)
            : r.kind === 'alarm' && r.repeat === 'once'
              ? validDay(r.date)
              : !r.date) &&
        Array.isArray(r.weekdays) &&
        (r.repeat === 'weekly'
            ? !!r.weekdays.length &&
              new Set(r.weekdays).size === r.weekdays.length &&
              r.weekdays.every((n) => Number.isInteger(n) && n >= 0 && n < 7)
            : !r.weekdays.length)
    )
}
export const reminderLimit = 500
export function validRules(rules: ReminderRule[]) {
    return (
        Array.isArray(rules) &&
        rules.length <= reminderLimit &&
        rules.every(validRule) &&
        new Set(rules.map((r) => r.id)).size === rules.length &&
        new Set(rules.map((r) => (r.kind === 'alarm' ? 'alarm:' + r.id : r.kind + ':' + r.target))).size ===
            rules.length
    )
}

/** 待办提醒默认跟随待办日期，单独设置过日期时以设置为准；其余规则取业务记录或规则自身的日期。 */
export function reminderDate(r: ReminderRule, source?: ReminderSource) {
    return r.kind === 'task' && r.date ? r.date : (source?.date ?? undefined)
}

export function occurrence(r: ReminderRule, after: number, source?: ReminderSource) {
    if (!r.enabled || (r.kind !== 'alarm' && (!source || source.inactive))) return
    const beijing = r.zone === 'beijing'
    const first = Math.max(after + r.lead * minute, r.start)
    const moment = (day: string) => reminderTime(day, r.time, r.zone)
    if (r.repeat === 'once') {
        const date = reminderDate(r, source) ?? r.date
        if (!date) return
        const at = moment(date)
        return at >= first ? at - r.lead * minute : undefined
    }
    if (r.repeat === 'hourly') {
        const d = new Date(first)
        const mins = beijing ? d.getUTCMinutes() : d.getMinutes()
        const delta = Number(r.time.slice(-2)) - mins
        const at = Math.floor(first / minute) * minute + delta * minute
        return (at < first ? at + 60 * minute : at) - r.lead * minute
    }
    const today = dateOf(first, r.zone)
    const start = source?.plan && source.plan.start > today ? source.plan.start : today
    // 仅在当地跳过排期日时额外查一周，避免周五的提醒落到周六。
    let limit = 7
    for (let i = 0; i <= limit; i++) {
        const day = shift(start, i)
        if (source?.plan && !source.plan.includes(day)) continue
        if (r.repeat === 'weekly' && !r.weekdays.includes(new Date(day).getUTCDay())) continue
        const at = moment(day)
        if (at >= first) return at - r.lead * minute
        if (Number.isNaN(at)) limit = 14
    }
}

export interface Delivery {
    at: number
    snooze?: number
    date?: string
}
export function nextDelivery(rule: ReminderRule, now: number, last?: Delivery, source?: ReminderSource) {
    if (!rule.enabled || source?.inactive || (rule.kind !== 'alarm' && !source)) return
    if (last && last.date !== (reminderDate(rule, source) ?? undefined)) last = undefined
    // 打卡只写今天。跨日后不能用今天的进度补响昨天的计划，主动延后到今天仍有效。
    const start = rule.kind === 'habit' ? new Date(now).setHours(0, 0, 0, 0) : 0
    if (
        last?.snooze &&
        last.snooze >= Math.max(start, now - grace) &&
        (!source?.plan || source.plan.includes(dateOf(last.snooze)))
    )
        return last.snooze
    // 休眠后每个规则最多补发最近一场。提前提醒窗口内首次添加时立即提醒。
    const from = Math.max(start, now - Math.max(grace, rule.lead * minute), (last?.at ?? -1) + 1)
    return occurrence(rule, from, source)
}
