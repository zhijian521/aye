import type { MatchPosition } from './match'

// 与旧项目 gameplay.json 的坐标容差及两端经验阈值一致。
export const ghostTolerance = 50
const lowEdge = 50
const highEdge = 150

function axis(value: number, max: number, likely: boolean) {
    const coordinate = Math.min(Math.max(value, 0), max)
    const low = Math.max(0, coordinate - ghostTolerance)
    const high = Math.min(max, coordinate + ghostTolerance)
    if (!likely || value < 0 || value > max) return [low, high]
    if (value <= lowEdge) return [low, Math.min(high, value)]
    if (value >= highEdge) return [Math.max(low, value), high]
    return [low, high]
}

export function ghostRange({ x, y, maxX, maxY }: MatchPosition, likely = false) {
    const [left, right] = axis(x, maxX, likely)
    const [bottom, top] = axis(y, maxY, likely)
    return { left, right, bottom, top }
}

export function hasLikelyGhostRange(position: MatchPosition) {
    if (position.precision !== 'range') return false
    const official = ghostRange(position)
    const likely = ghostRange(position, true)
    return (
        likely.left !== official.left ||
        likely.right !== official.right ||
        likely.bottom !== official.bottom ||
        likely.top !== official.top
    )
}
