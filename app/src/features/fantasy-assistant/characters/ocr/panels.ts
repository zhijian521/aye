import type { OcrLine } from '../../../../contracts/ocr'
import costs from '../../tools/level-costs.json' with { type: 'json' }
import { experienceFields, metricNames } from '../metrics'
import { schoolNames } from '../schools'

export type Block = NonNullable<OcrLine['bounds']> & { text: string }
export const center = (box: Block) => box.y + box.height / 2
export const compact = (s: string) => s.normalize('NFKC').replace(/\s/g, '')

export function rowsOf(lines: readonly OcrLine[]) {
    const boxes = lines.flatMap((line) => (line.bounds ? [{ ...line.bounds, text: compact(line.text) }] : []))
    const rows: Block[][] = []
    for (const box of boxes.sort((a, b) => center(a) - center(b))) {
        const row = rows.at(-1)
        if (row && center(box) - center(row[0]) < Math.min(row[0].height, box.height) * 0.6) row.push(box)
        else rows.push([box])
    }
    return rows.map((row) => row.sort((a, b) => a.x - b.x))
}

// 原始整数与旧版的「3,777.2万」统一换算成经验点数。按位补零避免浮点取整误差。
export function experiencePoints(value: string) {
    const match = /^(\d{1,9}|\d{1,3}(?:,\d{3}){1,2})(?:\.(\d{1,8}))?([万亿]?)$/.exec(value)
    if (!match) return
    const [, integer, fraction = '', unit] = match
    const digits = unit === '亿' ? 8 : unit === '万' ? 4 : 0
    if (fraction.length > digits) return
    const points = Number(integer.replaceAll(',', '') + fraction.padEnd(digits, '0'))
    if (points <= 999_999_999) return String(points)
}

// 绿底经验条的浅色细斜杠在缩放后可能只剩灰色像素。按独立字形定位，避免按数字位数平分。
function slashPosition(box: Block, image: ImageData, threshold: number) {
    const runs: { start: number; end: number; top: number; bottom: number; upper: number; lower: number }[] = []
    for (let x = Math.max(0, box.x); x < Math.min(image.width, box.x + box.width); x++) {
        for (let y = Math.max(0, box.y - 2); y < Math.min(image.height, box.y + box.height + 3); y++) {
            const offset = (y * image.width + x) * 4
            if (Math.min(image.data[offset], image.data[offset + 1], image.data[offset + 2]) < threshold) continue
            const last = runs.at(-1)
            if (!last || last.end < x - 1) runs.push({ start: x, end: x, top: y, bottom: y, upper: x, lower: x })
            else {
                last.end = x
                if (y <= last.top) {
                    last.top = y
                    last.upper = x
                }
                if (y > last.bottom) {
                    last.bottom = y
                    last.lower = x
                }
            }
        }
    }
    const separators = runs.filter(
        (r) =>
            r.bottom - r.top >= box.height * 0.65 &&
            r.end - r.start < box.height * 0.42 &&
            r.upper - r.lower > box.height * 0.12,
    )
    if (separators.length !== 1) return
    const position = runs.indexOf(separators[0])
    if (runs.length === box.text.length + 1 || (runs.length === box.text.length && box.text[position] === '1')) {
        return [box.text.slice(0, position), box.text.slice(position + Number(runs.length === box.text.length))]
    }
}

function experience(box: Block, image: ImageData, level: number) {
    const parts = box.text.split(/[/∕⁄]/).map(experiencePoints)
    if (parts.length <= 2 && parts.every((part) => part != null)) return parts
    if (!/^\d{10,19}$/.test(box.text)) return
    const required = costs.role.exp[level]
    const candidates = new Set<string>()
    for (const threshold of [200, 160, 130]) {
        const pair = slashPosition(box, image, threshold)
        if (!pair?.every((part) => /^(?:0|[1-9]\d{0,8})$/.test(part))) continue
        if (required && Number(pair[1]) !== required) continue
        candidates.add(pair.join('/'))
    }
    if (candidates.size === 1) return [...candidates][0].split('/')
    // 只有截图中等级对应的完整分母、且左侧末位不可能是误识别的斜杠，才允许按后缀恢复。
    if (!candidates.size && required && box.text.endsWith(String(required))) {
        const current = box.text.slice(0, -String(required).length)
        if (/^(?:0|[1-9]\d{0,8})$/.test(current) && !current.endsWith('1')) return [current, String(required)]
    }
}

function resource(text: string) {
    const parts = text.split('/')
    if (parts.length > 1 && parts.length <= 3 && parts.every((part) => /^\d{1,6}$/.test(part))) return parts.at(-1)
    // 满值时，重复的两段数字之间有时只读到一个 1。
    const repeated = /^(\d{2,5})1\1$/.exec(text)
    return repeated?.[1] ?? (/^\d{1,5}$/.test(text) ? text : undefined)
}

export function attributes(rows: Block[][], image: ImageData) {
    const fields: string[] = []
    const labels = [
        '名称',
        '帮派',
        '门派',
        '等级',
        '经验',
        '服务器',
        '区服',
        '游戏ID',
        '角色ID',
        '人物ID',
        'ID',
        ...metricNames('attributes', ''),
    ]
    const levels = new Set(
        rows.flatMap((row) =>
            row.flatMap((box, i) => {
                const value = box.text === '等级' ? row[i + 1]?.text : /^等级:?(\d+)$/.exec(box.text)?.[1]
                return value && /^\d{1,3}$/.test(value) ? [Number(value)] : []
            }),
        ),
    )
    const level = levels.size === 1 ? [...levels][0] : -1
    const school = rows.flat().find((b) => b.text === '门派')
    for (const row of rows) {
        for (const [i, block] of row.entries()) {
            // 整窗只读取人物面板所在列，避免场景坐标、聊天和侧边栏混入。
            if (school && block.x < school.x - school.height) continue
            if (
                school &&
                /^\d+\/\d+\/\d+$/.test(block.text) &&
                Math.abs(block.x - school.x) < school.height * 5 &&
                block.y > school.y &&
                block.y - school.y < school.height * 3
            ) {
                fields.push(`气血:${resource(block.text) ?? ''}`)
                continue
            }
            const text = block.text.replace(/id/i, 'ID').replace(/^教捷/, '敏捷')
            const label = labels.find(
                (key) =>
                    text === key ||
                    text.startsWith(key + ':') ||
                    (text.startsWith(key) && /^\d/.test(text.slice(key.length))),
            )
            if (!label) continue
            const next = row[i + 1]
            const inline = block.text.slice(label.length).replace(/^:/, '')
            if (!inline && (!next || next.x - block.x - block.width > block.height * 5)) continue
            const value = inline || next.text
            if (label.endsWith('ID')) {
                // 身份校验保留完整数字串，不能按普通属性截断或转为浮点数。
                if (/^\d+$/.test(value)) fields.push('ID:' + value)
            } else if (label === '经验' || label === '人物经验') {
                const source = inline ? block : next
                const start = i + (inline ? 1 : 2)
                const tail = row
                    .slice(start, start + 2)
                    .map((b) => b.text)
                    .join('')
                    .replace(/升级$/, '')
                const joined = /^[/∕⁄][\d,万亿.]+$/.test(tail) || (/[/∕⁄]$/.test(value) && /^[\d,万亿.]+$/.test(tail))
                const amount = experience({ ...source, text: joined ? value + tail : value }, image, level)
                if (amount) amount.forEach((part, index) => fields.push(experienceFields[index].name + ':' + part))
            } else if (label === '升级所需经验') {
                const required = experiencePoints(value)
                if (required) fields.push(label + ':' + required)
            } else if (['气血', '魔法', '活力', '体力'].includes(label)) {
                const limit = resource(value)
                if (limit) fields.push(`${label}:${limit}`)
            } else if (['名称', '门派', '帮派', '服务器', '区服'].includes(label)) {
                if (value && !labels.includes(value) && (label !== '门派' || schoolNames.includes(value)))
                    fields.push(`${label}:${value}`)
            } else if (/^\d{1,9}$/.test(value)) fields.push(`${label}:${value}`)
        }
    }
    return fields.join('\n')
}

export function schoolSkills(rows: Block[][], school: string) {
    const boxes = rows.flat()
    const ranked = schoolNames
        .map((name) => {
            const skills = metricNames('school-skills', name)
            return { name, skills, hits: skills.filter((skill) => boxes.some((b) => b.text === skill)).length }
        })
        .sort((a, b) => b.hits - a.hits)
    const best =
        ranked[0].hits >= 2 && ranked[0].hits > ranked[1].hits ? ranked[0] : ranked.find((s) => s.name === school)
    if (!best) return ''
    const fields = [`门派:${best.name}`]
    for (const box of boxes) {
        const matches = best.skills.filter(
            (skill) =>
                skill === box.text ||
                (box.text.length >= 3 && skill.length === box.text.length + 1 && skill.endsWith(box.text)),
        )
        if (matches.length !== 1) continue
        const levels = boxes.filter(
            (b) =>
                /^\d{1,3}级?$/.test(b.text) &&
                Math.abs(b.x - box.x) < box.height &&
                center(b) > center(box) &&
                center(b) - center(box) < box.height * 1.8,
        )
        if (levels.length === 1) fields.push(`${matches[0]}:${levels[0].text}`)
    }
    return fields.join('\n')
}
