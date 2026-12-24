import activities from './activities.json'

const zone = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
})
const dayMs = 86_400_000
const hourMs = 3_600_000
const chinaOffset = 8 * hourMs
const datePattern = /^\d{4}-\d{2}-\d{2}$/

export function chinaDay(time = Date.now()) {
    return zone.format(time)
}

export function dayTime(day: string) {
    if (!datePattern.test(day)) return NaN
    const value = Date.parse(`${day}T00:00:00Z`)
    return Number.isFinite(value) && isoDay(value) === day ? value : NaN
}

const isoDay = (value: number) => new Date(value).toISOString().slice(0, 10)

export function shiftDay(day: string, offset: number) {
    return isoDay(dayTime(day) + offset * dayMs)
}

export function chinaWeekday(day: string) {
    const time = dayTime(day)
    return Number.isFinite(time) ? new Date(time).getUTCDay() : NaN
}

export function chinaMoment(day: string, time: string) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return NaN
    const [hour, minute] = time.split(':').map(Number)
    return dayTime(day) + (hour * 60 + minute) * 60_000 - chinaOffset
}

export function nextChinaHourlyMoment(minute: number, now = Date.now()) {
    if (!Number.isInteger(minute) || minute < 0 || minute > 59 || !Number.isFinite(now)) return NaN
    const midnight = chinaMoment(chinaDay(now), '00:00')
    const hourStart = midnight + Math.floor((now - midnight) / hourMs) * hourMs
    const next = hourStart + minute * 60_000
    return next > now ? next : next + hourMs
}

interface MonthWeek {
    weeks: readonly number[]
    weekdays: readonly number[]
    anchorWeekday?: number
}

function monthWeek(date: number, rule: MonthWeek) {
    const weekday = new Date(date).getUTCDay()
    const anchor = rule.anchorWeekday ?? weekday
    const sunday = new Date(date + ((anchor - weekday + 7) % 7) * dayMs)
    return rule.weekdays.includes(weekday) && rule.weeks.includes(Math.ceil(sunday.getUTCDate() / 7))
}

export function activitySchedule(day: string) {
    const date = dayTime(day)
    if (!Number.isFinite(date)) return []
    const weekday = new Date(date).getUTCDay()
    return activities
        .flatMap(({ id, name, rule, slots, playerSourced, fuzzy }) => {
            if (
                rule.type === 'weekly' &&
                !rule.weekdays?.includes(weekday) &&
                !(rule.extra && monthWeek(date, rule.extra))
            )
                return []
            if (
                rule.type === 'monthWeek' &&
                !(
                    rule.weeks &&
                    rule.weekdays &&
                    monthWeek(date, { ...rule, weeks: rule.weeks, weekdays: rule.weekdays })
                )
            )
                return []
            const daily: { start: string; end?: string; nextDay?: boolean }[] =
                rule.type === 'hourly'
                    ? Array.from({ length: 24 }, (_, hour) => ({
                          start: `${String(hour).padStart(2, '0')}:${String(rule.minute).padStart(2, '0')}`,
                          end: undefined,
                          nextDay: false,
                      }))
                    : slots
            return daily.map(({ start, end, nextDay }) => ({
                id: `${day}:${id}:${start}`,
                activityId: id,
                name,
                frequency: rule.type,
                start,
                end,
                nextDay,
                at: chinaMoment(day, start),
                approximate: !!(fuzzy || playerSourced),
            }))
        })
        .sort((a, b) => a.at - b.at)
}
