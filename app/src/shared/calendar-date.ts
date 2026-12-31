/** 只在从真实时刻取出日期时读取设备时区。 */
export function localDate(now = new Date()) {
    const pad = (value: number) => String(value).padStart(2, '0')
    return `${String(now.getFullYear()).padStart(4, '0')}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** ISO 日期键按 UTC 解析。回读比较可排除被 Date 自动进位的无效日期。 */
export function validDay(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
    const day = new Date(value)
    return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value
}

/** 待办与习惯计划的起始年份至少为 0001。 */
export function validDate(value: unknown): value is string {
    return validDay(value) && !value.startsWith('0000')
}

// 固定日期之间只按公历日计算，不用本地午夜相减或在本地时刻上加 24 小时。
const dayMs = 86_400_000
export function daysBetween(from: string, to: string) {
    return (Date.parse(to) - Date.parse(from)) / dayMs
}

export function offsetDay(key: string, days: number) {
    return new Date(Date.parse(key) + days * dayMs).toISOString().split('T', 1)[0]
}

export function offsetMonth(key: string, months: number) {
    const date = new Date(key)
    const day = date.getUTCDate()
    date.setUTCMonth(date.getUTCMonth() + months + 1, 0)
    date.setUTCDate(Math.min(day, date.getUTCDate()))
    return date.toISOString().split('T', 1)[0]
}

/** 周一为 0，仅用于周一开头的视图。排期协议里周日仍为 0。 */
export function weekdayIndex(key: string) {
    return (new Date(key).getUTCDay() + 6) % 7
}

/** 保留同日内的夏令时调整。当地跳过整天时，不能把提醒移到另一天。 */
export function localTimestamp(day: string, time: string) {
    const date = new Date(day + 'T' + time)
    return localDate(date) === day ? date.getTime() : NaN
}
