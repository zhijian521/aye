// 双轴共用四段网格。用整数步长包住极值，净额正负跨零时保留一条零线。
export function trendScale(values: number[]) {
    const high = Math.max(0, ...values)
    const low = -Math.min(0, ...values)
    const below = low === 0 ? 0 : high === 0 ? 4 : Math.max(1, Math.min(3, Math.round((4 * low) / (high + low))))
    const required = Math.max(1, low / (below || 1), high / (4 - below || 1))
    const base = 10 ** Math.floor(Math.log10(required))
    const step = [1, 2, 2.5, 3, 4, 5, 6, 8, 10].map((n) => Math.ceil(n * base)).find((n) => n >= required)!
    const top = (4 - below) * step
    return {
        ticks: Array.from({ length: 5 }, (_, i) => top - i * step),
        y: (value: number) => ((top - value) * 25) / step,
    }
}
