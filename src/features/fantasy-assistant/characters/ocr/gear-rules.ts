import { gearOptions, gearSlots } from '../game-icons'
import rules from '../icon-catalog/character-rules.json' with { type: 'json' }
import { compact, type Block } from './panels'

export type GearSlot = typeof gearSlots[number]
export type GearTitle = { name: string; slot: GearSlot }

const gear = rules.gear
const catalog = gearSlots.flatMap(slot => gearOptions(slot.id).map(entry => ({
  name: entry.name, key: compact(entry.name), slot, min: entry.level, max: entry.level_hi ?? entry.level,
})))
const spiritSlots: Record<string, string> = { 手镯: 'bracelet', 耳饰: 'earring', 戒指: 'ring', 配饰: 'pendant', 佩饰: 'pendant' }

// 只允许一个字漏读或错读，至少两个字吻合。不用相似分数强行选出第一名。
function resembles(read: string, expected: string) {
  const gap = expected.length - read.length
  if (read.length < 2 || expected.length < 3 || gap < 0 || gap > 1) return false
  for (let i = 0; i < expected.length; i++) {
    if (expected[i] === read[i]) continue
    return expected.slice(i + 1) === read.slice(i + 1 - gap)
  }
  return true
}

export function catalogTitle(blocks: Block[], headers: string[], level?: number) {
  const kind = headers.map(line => /灵饰类型.*?(手镯|耳饰|戒指|配饰|佩饰)/.exec(line)?.[1]).find(Boolean)
  const names = blocks.filter(box => /^[\u4e00-\u9fff()]{2,12}$/.test(box.text))
  const pool = catalog.filter(entry => !kind || entry.slot.id === spiritSlots[kind])
  // 两轮识别一起校对，先找完整名称，再按灵饰类型和等级尝试修复一个字。
  const find = (exact: boolean) => pool.flatMap(entry => {
    if (!exact && level != null && (entry.min > level || level > entry.max)) return []
    const title = names.find(box => exact ? box.text === entry.key : resembles(box.text, entry.key))
    return title ? [{ name: entry.name, slot: entry.slot, title }] : []
  })
  let matches = find(true)
  if (!matches.length && (kind || level != null)) matches = find(false)
  const first = matches[0]
  if (first && matches.every(entry => entry.name === first.name && entry.slot.id === first.slot.id)) return first
}

// 玉魄没有图鉴等级。阴阳必须直接读到，不能通过名称相似度互相替换。
export function jadeTitle(text: string): GearTitle | undefined {
  const match = /^([\u4e00-\u9fff]{2,4})[·•.・]?(阴|阳)$/.exec(text)
  if (!match) return
  const [, title, side] = match
  if (title !== '玉魄' && !resembles(title, '上古玉魄')) return
  const slot = gearSlots.find(item => item.name === `玉魄·${side}`)
  if (slot) return { name: title === '玉魄' ? slot.name : '上古' + slot.name, slot }
}

const aliases: Record<string, string> = { 节中: '命中', 防脚: '防御', 磨法: '魔法', 固伤: '固定伤害' }

// 沿用编辑器的部位词表。完整词条优先，模糊匹配只在当前部位允许的属性中进行。
export function gearRules(slot: GearSlot) {
  const labels = new Set([...slot.base, ...slot.extra, ...slot.gem])
  if (labels.has('抵抗封印命中等级')) labels.add('抵抗封印等级')
  const stat = (word: string) => {
    if (labels.has(word) || gear.statLabels.includes(word)) return word
    const alias = aliases[word]
    if (labels.has(alias)) return alias
    const matches = [...labels].filter(label => resembles(word, label))
    return matches.length === 1 ? matches[0] : undefined
  }
  return { stat, effects: slot.effects, spirit: slot.category === 'spirit' }
}

export function gearEffect(label: string, value: string, alternate: string) {
  const choices = label === '特技' ? gear.actives : label === '特效' ? gear.specials : []
  if (choices.includes(value)) return value
  // 「愤怒」和「暴怒」只差一个字，短词须由复读结果和词表共同确认。
  if (alternate.startsWith(label)) {
    const retry = alternate.slice(label.length).replace(/^:/, '')
    if (choices.includes(retry) && retry.length === value.length &&
        [...retry].filter((char, i) => char !== value[i]).length === 1) return retry
  }
  const matches = choices.filter(option => resembles(value, option))
  return matches.length === 1 ? matches[0] : value
}
