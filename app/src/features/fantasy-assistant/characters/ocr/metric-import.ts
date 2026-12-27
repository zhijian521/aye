import type { CharacterDraft, CharacterMetric } from '../../../../contracts/characters'
import type { OcrLine } from '../../../../contracts/ocr'
import { matchText, parseMatchInput } from '../../recognition/match'
import { schoolNames } from '../schools'
import { experiencePoints } from './panels'
import { metricLimit, metricNames, metricPanes, type Group, type MetricKey } from '../metrics'

type Identity = Pick<CharacterDraft, 'name' | 'school' | 'server' | 'gameId'>
export interface MetricImport {
    basics: Partial<Pick<CharacterDraft, 'name' | 'school' | 'guild' | 'level'>>
    metrics: CharacterMetric[]
    pane: string
}

// 只拼接同一行的文字块，避免把相邻行的数字当成当前字段的值。
export function screenshotText(lines: readonly OcrLine[]) {
    if (lines.some((line) => !line.bounds)) return lines.map((line) => line.text).join('\n')
    const rows: OcrLine[][] = []
    for (const line of [...lines].sort((a, b) => a.bounds!.y - b.bounds!.y)) {
        const last = rows.at(-1)
        if (last && line.bounds!.y - last[0].bounds!.y < Math.min(last[0].bounds!.height, line.bounds!.height) * 0.55)
            last.push(line)
        else rows.push([line])
    }
    return rows
        .map((row) =>
            row
                .sort((a, b) => a.bounds!.x - b.bounds!.x)
                .map((line) => line.text)
                .join(' '),
        )
        .join('\n')
}

const aliases = new Map([
    ['法术伤害', '法伤'],
    ['法术防御', '法防'],
])
const compact = (text: string) => text.normalize('NFKC').replace(/\s/g, '')

function identityConflict(lines: readonly { text: string }[], draft: Identity) {
    const server = compact(draft.server)
    const id = compact(draft.gameId ?? '').replace(/^0+/, '')
    for (const { text } of lines) {
        const normalized = text.normalize('NFKC')
        for (const match of normalized.matchAll(
            /(?:^|[\s,;])(?:游戏\s*|角色\s*|人物\s*)?ID\s*:?\s*(\d+)(?=$|[\s,;])/gi,
        )) {
            if (id && match[1].replace(/^0+/, '') !== id) return true
        }
        for (const match of normalized.matchAll(/(?:^|[\s,;])(?:服务器|区服)\s*:?\s*([^\s,;]+)/g)) {
            if (server && compact(match[1]) !== server) return true
        }
    }
    return false
}

export function parseMetrics(input: string, draft: Identity, pane?: string): MetricImport | 'unmatched' | 'mismatch' {
    const lines = parseMatchInput(input)
    const basics: MetricImport['basics'] = {}
    const identity = matchText(
        'character',
        lines.filter((line) =>
            /^(?:角色名|昵称|名称|(?:角色)?等级|\d{1,3}级$)/.test(line.text.normalize('NFKC').replace(/\s/g, '')),
        ),
    )
    const names = new Set(
        identity.candidates[0]?.fields.filter((field) => field.label === '名称').map((field) => field.value),
    )
    if (names.size > 1) return 'unmatched'
    if (identity.status === 'matched') {
        const fields = identity.candidates[0].fields
        basics.name = fields.find((field) => field.label === '名称')!.value
        basics.level = Number(fields.find((field) => field.label === '等级')!.value)
    }
    const schools = new Set(
        lines
            .map((line) => /^门派:(.+)$/.exec(compact(line.text))?.[1])
            .filter((name) => name && schoolNames.includes(name)),
    )
    if (schools.size > 1) return 'unmatched'
    const [school] = schools
    if (
        (school && draft.school.trim() && school !== draft.school.trim()) ||
        identityConflict(lines, draft) ||
        (draft.name.trim() && names.size && !names.has(draft.name.trim()))
    )
        return 'mismatch'
    if (school) basics.school = school
    const guilds = new Set(lines.map((line) => /^帮派:(.{1,60})$/.exec(compact(line.text))?.[1]).filter(Boolean))
    if (guilds.size === 1) basics.guild = [...guilds][0]
    const known = new Map<string, MetricKey>()
    for (const group of Object.keys(metricPanes) as Group[]) {
        for (const name of metricNames(group, school || draft.school)) known.set(name, { group, name })
    }
    const values = new Map<string, Set<number>>()
    // 先识别完整字段边界，再解析读数。数字后可紧接下一项，不能从其他中文词语中截取后缀。
    const labels = [...known.keys(), ...aliases.keys()].sort((a, b) => b.length - a.length).join('|')
    const pattern = new RegExp(
        `(?:^|[,;]|(?<=\\d|级))(${labels})(?:等级)?:?([\\d,]+?)(?:级)?(?=$|[,;](?!\\d)|修炼经验|${labels})`,
        'gu',
    )
    for (const { text } of lines) {
        const normalized = text
            .normalize('NFKC')
            .replace(/(?<=\d)\s+(?=\d)/g, '|')
            .replace(/\s/g, '')
            .replace(/^((?:人物)?经验|升级所需经验):?([\d,.万亿]+)(?:\/([\d,.万亿]+))?$/, (_, label, first, second) => {
                const value = experiencePoints(first)
                if (!value) return ''
                if (!second) return (label === '升级所需经验' ? label : '人物经验') + ':' + value
                const required = experiencePoints(second)
                return required && label !== '升级所需经验' ? '人物经验:' + value + ';升级所需经验:' + required : ''
            })
            .replace(/(修炼|控制力|育兽术)(?:等级)?:?(\d+)\/(\d+)(?:修炼经验:?\d+\/\d+)?/g, (_, label, level, max) =>
                Number(level) <= Number(max) ? label + ':' + level + ';' : ';',
            )
        if (/^(?:角色名|昵称|名称|帮派|服务器|区服|(?:游戏|角色|人物)?ID)/i.test(normalized)) continue
        for (const [, raw, number] of normalized.matchAll(pattern)) {
            if (!/^(?:\d{1,9}|\d{1,3}(?:,\d{3}){1,2})$/.test(number)) continue
            const name = aliases.get(raw) ?? raw
            const field = known.get(name)
            const value = Number(number.replaceAll(',', ''))
            if (!field || value > metricLimit(field) || (field.group !== 'attributes' && value > 200)) continue
            if (!values.has(name)) values.set(name, new Set())
            values.get(name)!.add(value)
        }
    }
    const metrics: CharacterMetric[] = []
    const counts = new Map<string, number>()
    for (const [name, candidates] of values) {
        if (candidates.size !== 1) continue
        const field = known.get(name)!
        if (pane && metricPanes[field.group] !== pane) continue
        const [value] = candidates
        metrics.push({ ...field, value })
        const tab = metricPanes[field.group]
        counts.set(tab, (counts.get(tab) ?? 0) + 1)
    }
    if (!metrics.length && !Object.keys(basics).length) return 'unmatched'
    // 截图优先使用面板类型；原文或局部截图按有效读数最多的分区跳转。
    const primary = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0]
    return { basics, metrics, pane: pane ?? primary ?? 'attrs' }
}
