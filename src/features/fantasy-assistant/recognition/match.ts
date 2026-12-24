import type { OcrLine } from '../../../contracts/ocr'
import { parseGhostTasks } from './ghost-parse'
import { maps, type GhostMap } from './maps'

export interface SourceLine {
    id: string
    text: string
}
export type Scene = 'character' | 'announcement' | 'ghost'
interface MatchField {
    label: string
    value: string
    source: readonly SourceLine[]
}
export interface MatchPosition {
    x: number
    y: number
    maxX: number
    maxY: number
    map: string
    image?: string
    precision: 'point' | 'range' | 'whole'
}
interface MatchCandidate {
    source: readonly SourceLine[]
    kind: string
    fields: MatchField[]
    uncertain: string[]
    position?: MatchPosition
}

const maxText = 16000
const maxLines = 200
const normalize = (text: string) =>
    text
        .normalize('NFKC')
        .replace(/[，、]/g, ',')
        .replace(/\s+/g, '')
const mapLookup = new Map(maps.flatMap((map) => [map.name, ...map.aliases].map((name) => [name, map] as const)))
const places = [...mapLookup.keys()].sort((a, b) => b.length - a.length)
const field = (label: string, value: string, source: readonly SourceLine[]): MatchField => ({ label, value, source })
const ghostMaps = maps.filter((map): map is GhostMap => map.maxX !== undefined && map.maxY !== undefined)

export function matchLiveGhost(lines: readonly OcrLine[]): MatchCandidate[] {
    const report = parseGhostTasks(
        lines.map((line, index) => ({ text: line.text, y: line.bounds?.y ?? index })),
        ghostMaps,
    )
    if (!report.tasks.length) return ghost(lines)
    return report.tasks.map(({ kind, map, mapText, x, y, reveal, raw }) => {
        const source = [{ id: kind, text: raw }]
        const fields = [field('地图', map?.name ?? mapText, source), field('坐标', `${x}, ${y}`, source)]
        const whole = x === 0 && y === 0 && map?.noCoord
        const valid = map && x >= 0 && y >= 0 && x <= map.maxX && y <= map.maxY && (whole || x || y)
        const position: MatchPosition | undefined = valid
            ? {
                  x,
                  y,
                  maxX: map.maxX,
                  maxY: map.maxY,
                  map: map.name,
                  image: map.image,
                  precision: whole ? 'whole' : reveal === 'exact' || reveal === 'silent' ? 'point' : 'range',
              }
            : undefined
        const uncertain = position ? [] : ['未能确认地图、范围或坐标，请核对任务栏']
        return { kind: kind === 'small' ? '小鬼' : '大鬼', source, fields, uncertain, position }
    })
}

export function parseMatchInput(input: string): SourceLine[] {
    if (input.length > maxText) throw new Error('输入最多 16,000 个字符。')
    if (/^\s*\[\s*(?:\{|\])/.test(input)) {
        const value: unknown = JSON.parse(input)
        if (
            !Array.isArray(value) ||
            value.length > maxLines ||
            !value.every(
                (line) =>
                    line &&
                    typeof line === 'object' &&
                    typeof line.id === 'string' &&
                    typeof line.text === 'string' &&
                    line.id.trim(),
            )
        )
            throw new Error('需要包含 id 和 text 的文字块数组。')
        if (new Set(value.map((line) => line.id)).size !== value.length) throw new Error('文字块 ID 不能重复。')
        return value.map(({ id, text }) => ({ id, text }))
    }
    const lines = input.split(/\r?\n/)
    if (lines.length > maxLines) throw new Error('最多匹配 200 行文字。')
    return lines.flatMap((text, index) => (text.trim() ? [{ id: String(index + 1), text }] : []))
}

function character(lines: readonly SourceLine[]): MatchCandidate[] {
    const fields = lines.flatMap((line): MatchField[] => {
        const text = line.text
            .normalize('NFKC')
            .trim()
            .replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '')
        const result: MatchField[] = []
        const name = /^(?:角色名称|角色名|昵称|名称)\s*:\s*([^\s,;]{1,24})(?=\s|$|[,;])/.exec(text)
        const level =
            /(?:^|\s|[,;])(?:角色)?等\s*级\s*:?\s*(\d{1,3})(?![\d.])/.exec(text) ?? /^(\d{1,3})\s*级$/.exec(text)
        if (name) result.push(field('名称', name[1], [line]))
        if (level && Number(level[1]) >= 1 && Number(level[1]) <= 200)
            result.push(field('等级', String(Number(level[1])), [line]))
        return result
    })
    if (!fields.length) return []
    const uncertain = ['名称', '等级'].flatMap((label) => {
        const count = new Set(fields.filter((item) => item.label === label).map(({ value }) => value)).size
        return count === 1 ? [] : [count ? `${label}有多个不同候选` : `没有可靠的${label}`]
    })
    return [
        {
            kind: '角色信息',
            fields,
            uncertain,
            source: lines.filter((line) => fields.some((item) => item.source.includes(line))),
        },
    ]
}

function blocks(lines: readonly SourceLine[], starts: RegExp, ends?: RegExp) {
    const result: SourceLine[][] = []
    let current: SourceLine[] | undefined
    for (const line of lines) {
        const text = normalize(line.text)
        if (starts.test(text)) {
            current = [line]
            result.push(current)
        } else if (ends?.test(text)) current = undefined
        else if (current && current.length < 6) current.push(line)
    }
    return result
}

function ghost(lines: readonly SourceLine[]): MatchCandidate[] {
    return blocks(lines, /^(?:钟馗抓鬼|降服千年厉鬼)/, /^[\[【]/).flatMap((source): MatchCandidate[] => {
        const text = normalize(source.map((line) => line.text).join(''))
        const kind = text.includes('钟馗抓鬼') ? '小鬼' : '大鬼'
        const match =
            /(?:前往|去)([\p{Script=Han}]{2,12}?)(?:的)?\(?(\d{1,4}),(\d{1,4})(?![\dA-Za-z.])\)?(附近|处)?(?=$|[抓降捉。！；;])/u.exec(
                text,
            )
        if (!match) return [{ kind, source, fields: [], uncertain: ['未能确认地图和坐标；不自动修正数字'] }]
        const map = mapLookup.get(match[1])
        const x = Number(match[2]),
            y = Number(match[3])
        const fields = [
            field('地图', map?.name ?? match[1], source),
            field('坐标', `${x}, ${y}`, source),
            field('提示范围', match[4] === '附近' ? '附近' : match[4] === '处' ? '精确点' : '未标示范围', source),
        ]
        const uncertain: string[] = []
        if (!map?.maxX || !map.maxY) uncertain.push('未收录此地图的坐标域')
        if (!match[4] && (x || y)) uncertain.push('没有明确的坐标范围提示')
        if (x === 0 && y === 0 && !map?.noCoord) uncertain.push('零坐标需核对原图')
        if (map?.maxX !== undefined && map.maxY !== undefined && (x > map.maxX || y > map.maxY))
            uncertain.push('提示点超出地图坐标域，请核对')
        const position: MatchCandidate['position'] =
            map?.maxX &&
            map.maxY &&
            x <= map.maxX &&
            y <= map.maxY &&
            (match[4] || (!x && !y && map.noCoord)) &&
            (x || y || map.noCoord)
                ? {
                      x,
                      y,
                      maxX: map.maxX,
                      maxY: map.maxY,
                      map: map.name,
                      image: map.image,
                      precision: !x && !y ? 'whole' : match[4] === '处' ? 'point' : 'range',
                  }
                : undefined
        return [{ kind, source, fields, uncertain, ...(position && { position }) }]
    })
}

const announcementPatterns = [
    [
        '梦魇夜叉',
        /^(?:突然受到).{1,30}的惊扰[,，]一群携带宝贝的(?:梦[魇魔]?夜[叉又])又?(?:跑到|出现在)了?([^，,!！。]+)/,
    ],
    ['妖王', /妖王脑袋上敲出.*一个大包.*妖王气得正在([^，,!！。]+?)寻衅闹事/],
    ['幼儿园', /(?:砸坏|挖塌|挖破|挖坏|挖垮)了?怪物幼儿园[,，](?:一群)?宝宝(?:正在|逃到了?)([^，,!！。]+)/],
    ['星宿', /^(?:传说中的)?二十八星宿(?:已经)?(?:降临|下凡|现身|出现在)([^。！!]*?)(?:[,，]等待|[。！!]|$)/],
    ['衣冠古丘', /^\(衣冠古丘\).*?([\p{Script=Han}]+\(\d{1,4},\d{1,4}\))处忽然出现一座诡异的墓碑/u],
    ['封妖', /(?:砸坏|挖塌|挖破|挖坏|放出).*?妖怪.*?妖怪正在([^，,!！。]+?)(?:四处)?(?:肆虐|作乱)/],
] as const

function announcement(lines: readonly SourceLine[]): MatchCandidate[] {
    return blocks(lines, /^[\[【]/).flatMap((source): MatchCandidate[] => {
        const [, text] = /^(?:\[系统\]|【系统】)(.*)/.exec(normalize(source.map((line) => line.text).join(''))) ?? []
        if (!text) return []
        const hit = announcementPatterns.flatMap(([kind, cue]) => {
            const match = cue.exec(text)
            return match ? [{ kind, destination: match[1] }] : []
        })[0]
        if (!hit) return []
        let remaining = hit.destination
        const found = new Set<string>()
        for (const place of places) {
            if (!remaining.includes(place)) continue
            found.add(mapLookup.get(place)!.name)
            remaining = remaining.replaceAll(place, '')
        }
        const coordinates = /\((\d{1,4}),(\d{1,4})\)/.exec(hit.destination)
        const fields = [...found].map((place) => field('地图', place, source))
        if (coordinates) fields.push(field('坐标', `${coordinates[1]}, ${coordinates[2]}`, source))
        return [{ kind: hit.kind, source, fields, uncertain: found.size ? [] : ['未能确认地图'] }]
    })
}

export function matchText(scene: Scene, lines: readonly SourceLine[]) {
    if (lines.length > maxLines) throw new Error('最多匹配 200 行文字。')
    if (lines.reduce((size, line) => size + line.text.length, 0) > maxText) throw new Error('输入最多 16,000 个字符。')
    const candidates = scene === 'character' ? character(lines) : scene === 'ghost' ? ghost(lines) : announcement(lines)
    return {
        version: '1',
        status: !candidates.length
            ? 'no-match'
            : candidates.some((candidate) => candidate.uncertain.length)
              ? 'ambiguous'
              : 'matched',
        candidates,
    } as const
}
