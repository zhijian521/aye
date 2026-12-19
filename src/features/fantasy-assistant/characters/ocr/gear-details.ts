import { gearEffect, gearRules, type GearSlot } from './gear-rules'

type Rules = ReturnType<typeof gearRules>
export type GearLine = { text: string; alternate: string }

function normalize(text: string) {
  return text.replace(/[【〔]/g, '[').replace(/[】〕]/g, ']').replace(/[−﹣]/g, '-')
    .replace(/^炼等级(?=\d)/, '锻炼等级').replace(/(?:镶嵌?|钱|罐嵌)宝石/, '镶嵌宝石')
    .replace('修理失收', '修理失败').replace(/^防御(?=\d+\[)/, '防御+')
}

function attributes(text: string, alternate: string, rules: Rules) {
  const results: string[] = []
  // 数值保留原图的符号、小数与括号。掩码只帮助确认同一数值前的标签。
  const pattern = /([\u4e00-\u9fff]+):?([+-]\d+(?:\.\d+)?%?)(?:\[([+-]\d+(?:\.\d+)?%?)\]?)?/g
  const second = [...alternate.matchAll(pattern)]
  for (const [, word, amount, extra] of text.matchAll(pattern)) {
    let label = rules.stat(word)
    if (!label) {
      const matching = second.filter(match => match[2] === amount)
      if (matching.length === 1) label = rules.stat(matching[0][1])
    }
    if (label) results.push(`${label}：${amount}${extra ? ` [${extra}]` : ''}`)
  }
  return results
}

// 熔炼行常用「+1防御 +10气血」，手动添加的熔炼行也使用同一属性分组。
function meltFields(text: string, slot: GearSlot) {
  const fields = []
  const prefix = /^[+-]/.test(text)
  const pattern = prefix ? /([+-]\d+)([\u4e00-\u9fff]+)/g : /([\u4e00-\u9fff]+):?([+-]\d+)/g
  for (const [, first, second] of text.matchAll(pattern)) {
    const [label, value] = prefix ? [second, first] : [first, second]
    if (slot.base.includes(label) || slot.extra.includes(label)) fields.push({ label, group: 'melt', value })
  }
  return fields
}

function condition(text: string) {
  const result: string[] = []
  const element = /五行:?([金木水火土])/.exec(text)
  if (element) result.push('五行：' + element[1])
  for (const [, label, value] of text.matchAll(/(耐久度|锻炼等级|精炼等级|灵尘等级|修理失败|开运孔数):?(\d+(?:次|孔\/?\d+孔)?)/g)) {
    result.push(`${label.replace(/^(锻炼|精炼)等级$/, '$1')}：${value.replace(/孔(?=\d)/, '孔/')}`)
  }
  const gem = /镶嵌宝石:?([\u4e00-\u9fff、]+)/.exec(text)
  if (gem) result.push('镶嵌宝石：' + gem[1])
  return result
}

export function gearDetails(lines: GearLine[], slot: GearSlot) {
  const rules = gearRules(slot)
  const details: string[] = []
  const melt: ReturnType<typeof meltFields> = []
  let section: '属性' | '跳过' | '套装效果' | '熔炼' = '属性'
  for (const line of lines) {
    const text = normalize(line.text)
    const alternate = normalize(line.alternate)
    if (/^临时/.test(text)) continue
    const heading = /^\[?熔炼效果\]?:?/.exec(text)
    // 制造者之后通常没有常规属性，但可能另起熔炼段。
    if (heading && slot.category === 'equipment') section = '熔炼'
    else if (/制造者|强化打造/.test(text)) section = '跳过'
    if (section === '熔炼') {
      melt.push(...meltFields(text.slice(heading?.[0].length ?? 0), slot))
      continue
    }
    if (section === '跳过') continue
    if (/^\[?套装效果/.test(text)) {
      if (rules.spirit) break
      section = '套装效果'
      // 独立的【套装效果】右侧可能是透明面板后的地图文字。
      const value = /^套装效果:(.+)/.exec(text)?.[1]
      if (value) details.push('套装效果：' + value)
      continue
    }
    // 钟灵石只记名称和等级，不把后面的单件和套装加成算进灵饰词条。
    const stone = rules.spirit && /^(?:特效|钟灵石|套装):?([\u4e00-\u9fff]+)[(\[]?(\d+)级/.exec(text)
    if (stone) {
      details.push(`钟灵石：${stone[1]}(${stone[2]}级)`)
      break
    }
    const effect = /^(奇袭道具|奇袭特技|特技|特效|套装|符石组合):?(.+)/.exec(text)
    if (effect && rules.effects.includes(effect[1])) {
      const [, label, raw] = effect
      const value = raw.replace(/^\[?空\]?$/, '[空]').replace(/([\u4e00-\u9fff])(\d+级)$/, '$1($2)')
      details.push(`${label}：${gearEffect(label, value, alternate)}`)
      if (rules.spirit) break
      section = '属性'
      continue
    }
    details.push(...condition(text))
    for (const stat of attributes(text, alternate, rules)) {
      if (section === '属性') details.push(stat)
      else {
        const state = /已生效|未生效/.exec(text)?.[0]
        details.push(`${section}：${stat.replace('：', '')}${state ? `(${state})` : ''}`)
      }
    }
  }
  if (melt.length) details.push('属性：' + JSON.stringify(melt))
  return details.join('\n')
}
