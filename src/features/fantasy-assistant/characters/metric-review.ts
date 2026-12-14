import type { OcrLine } from '../../../contracts/ocr'
import { matchText, parseMatchInput } from '../recognition/match'
import { metricKey, metricLimit, metricNames, metricPanes, type Group, type MetricInput, type MetricKey } from './metrics'

export type ReviewDraft = { name: string; server: string; gameId: string; level: number | null | ''; school: string; metrics: MetricInput[] }
export type Change = { key: string; name: string; before?: string | number; after: string | number; field?: MetricKey }

// 只拼接同一行的文字块，避免把相邻行的数字当成当前字段的值。
export function screenshotText(lines: readonly OcrLine[]) {
  if (lines.some(line => !line.bounds)) return lines.map(line => line.text).join('\n')
  const rows: OcrLine[][] = []
  for (const line of [...lines].sort((a, b) => a.bounds!.y - b.bounds!.y)) {
    const last = rows.at(-1)
    if (last && line.bounds!.y - last[0].bounds!.y < Math.min(last[0].bounds!.height, line.bounds!.height) * .55) last.push(line)
    else rows.push([line])
  }
  return rows.map(row => row.sort((a, b) => a.bounds!.x - b.bounds!.x).map(line => line.text).join(' ')).join('\n')
}

const aliases = new Map([['法术伤害', '法伤'], ['法术防御', '法防']])
const compact = (text: string) => text.normalize('NFKC').replace(/\s/g, '')

function identityConflict(lines: readonly { text: string }[], draft: ReviewDraft) {
  const server = compact(draft.server)
  const id = compact(draft.gameId).replace(/^0+/, '')
  for (const { text } of lines) {
    const normalized = text.normalize('NFKC')
    for (const match of normalized.matchAll(/(?:^|[\s,;])(?:游戏\s*|角色\s*|人物\s*)?ID\s*:?\s*(\d+)(?=$|[\s,;])/gi)) {
      if (id && match[1].replace(/^0+/, '') !== id) return true
    }
    for (const match of normalized.matchAll(/(?:^|[\s,;])(?:服务器|区服)\s*:?\s*([^\s,;]+)/g)) {
      if (server && compact(match[1]) !== server) return true
    }
  }
  return false
}

export function reviewMetrics(input: string, draft: ReviewDraft) {
  const lines = parseMatchInput(input)
  const changes: Change[] = []
  const identity = matchText('character', lines.filter(line => /^(?:角色名|昵称|名称|(?:角色)?等级|\d{1,3}级$)/.test(line.text.normalize('NFKC').replace(/\s/g, ''))))
  const names = new Set(identity.candidates[0]?.fields.filter(field => field.label === '名称').map(field => field.value))
  if (names.size > 1) return []
  if (identity.status === 'matched') {
    const fields = identity.candidates[0].fields
    const name = fields.find(field => field.label === '名称')!.value
    const level = Number(fields.find(field => field.label === '等级')!.value)
    if (name !== draft.name) changes.push({ key: 'name', name: '名称', before: draft.name || undefined, after: name })
    if (level !== draft.level) changes.push({ key: 'level', name: '等级', before: draft.level || undefined, after: level })
  }
  const known = new Map<string, MetricKey>()
  for (const group of Object.keys(metricPanes) as Group[]) {
    for (const name of metricNames(group, draft.school)) known.set(name, { group, name })
  }
  const values = new Map<string, Set<number>>()
  // 先识别完整字段边界，再解析读数。数字后可紧接下一项，不能从其他中文词语中截取后缀。
  const labels = [...known.keys(), ...aliases.keys()].sort((a, b) => b.length - a.length).join('|')
  const pattern = new RegExp(`(?:^|[,;]|(?<=\\d|级))(${labels})(?:等级)?:?([\\d,]+?)(?:级)?(?=$|[,;](?!\\d)|修炼经验|${labels})`, 'gu')
  for (const { text } of lines) {
    const normalized = text.normalize('NFKC').replace(/(?<=\d)\s+(?=\d)/g, '|').replace(/\s/g, '')
      .replace(/(修炼|控制力|育兽术)(?:等级)?:?(\d+)\/(\d+)(?:修炼经验:?\d+\/\d+)?/g,
        (_, label, level, max) => Number(level) <= Number(max) ? label + ':' + level + ';' : ';')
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
  for (const [name, candidates] of values) {
    if (candidates.size !== 1) continue
    const field = known.get(name)!
    const key = metricKey(field)
    const before = draft.metrics.find(item => metricKey(item) === key)?.value
    const [after] = candidates
    if (String(before) !== String(after)) changes.push({ key, name, field, before, after })
  }
  const mismatch = identityConflict(lines, draft) || (!!draft.name.trim() && names.size > 0 && !names.has(draft.name.trim()))
  return changes.map(change => ({ ...change, checked: !mismatch }))
}
