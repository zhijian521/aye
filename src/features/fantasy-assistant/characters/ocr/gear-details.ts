import { gearEffect } from './gear-effects'
import { gearRules, type GearSlot } from './gear-rules'

type Rules = ReturnType<typeof gearRules>
export type GearLine = { text: string; alternate: string; adjacent: boolean }

function normalize(text: string) {
    return text
        .replace(/[【〔]/g, '[')
        .replace(/[】〕]/g, ']')
        .replace(/[−﹣]/g, '-')
        .replace(/^炼等级(?=\d)/, '锻炼等级')
        .replace(/(?:镶嵌?|钱|罐嵌)宝石/, '镶嵌宝石')
        .replace('修理失收', '修理失败')
        .replace(/^防御(?=\d+\[)/, '防御+')
}

function attributes(text: string, alternate: string, rules: Rules) {
    const results: string[] = []
    // 数值保留原图的符号、小数与括号。掩码只帮助确认同一数值前的标签。
    const pattern = /([\u4e00-\u9fff]+):?([+-]\d+(?:\.\d+)?%?)(?:\[([+-]\d+(?:\.\d+)?%?)\]?)?/g
    const second = [...alternate.matchAll(pattern)]
    for (const [, word, amount, extra] of text.matchAll(pattern)) {
        let label = rules.stat(word)
        if (!label) {
            const matching = second.filter((match) => match[2] === amount)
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
    for (const [, label, value] of text.matchAll(
        /(耐久度|锻炼等级|精炼等级|灵尘等级|修理失败|开运孔数):?(\d+(?:次|孔\/?\d+孔)?)/g,
    )) {
        result.push(`${label.replace(/^(锻炼|精炼)等级$/, '$1')}：${value.replace(/孔(?=\d)/, '孔/')}`)
    }
    const gem = /镶嵌宝石:?([\u4e00-\u9fff、]+)/.exec(text)
    if (gem) result.push('镶嵌宝石：' + gem[1])
    return result
}

const effectHeading = /^\[?(奇袭道具|奇袭特技|特技|特效(?!加成)|钟灵石|套装效果|套装|符石组合)\]?:?/
const stonePattern = /^([\u4e00-\u9fff·•.]+|163)[(\[]?(\d+)级/

function fixedEffect(label: string, raw: string, alternate: string) {
    if (label === '钟灵石') {
        const stone = stonePattern.exec(raw)
        if (stone) {
            const retry = stonePattern.exec(alternate)
            const name = gearEffect('钟灵石', stone[1], retry?.[2] === stone[2] ? retry[1] : '')
            return (name ?? stone[1]) + '(' + stone[2] + '级)'
        }
    }
    return gearEffect(label, raw, alternate)
}

// 只接相邻同列的短行，拼出已知词条才消耗续行，避免把下一条属性或透出的背景文字当成装备效果。
function readEffect(lines: GearLine[], index: number, rules: Rules) {
    const { text, alternate } = lines[index]
    const heading = effectHeading.exec(text)
    if (!heading) return
    const field = heading[1]
    if (!(rules.spirit && field === '钟灵石') && !rules.effects.includes(field === '套装效果' ? '套装' : field)) return
    const label = rules.spirit ? '钟灵石' : field
    const raw = text.slice(heading[0].length)
    const retry = effectHeading.exec(alternate)
    const second = retry?.[1] === field ? alternate.slice(retry[0].length) : ''
    let value = fixedEffect(label, raw, second)
    let end = index
    let part = raw,
        other = second
    for (let j = index + 1; j <= index + 3 && lines[j]?.adjacent; j++) {
        if (rules.spirit ? stonePattern.test(part) : value === part) break
        const next = lines[j]
        if (effectHeading.test(next.text) || !/^[\u4e00-\u9fff·()0-9]{1,12}$/.test(next.text)) break
        if (value && rules.spirit && !/^\(?\d+级\)?$/.test(next.text)) break
        part += next.text
        other += next.alternate
        const joined = fixedEffect(label, part, other)
        if (joined && (!value || joined === part || rules.spirit)) {
            value = joined
            end = j
        }
    }
    if (!value && raw && !(field === '套装效果' && (rules.spirit || text.startsWith('[')))) {
        value = raw.replace(/^\[?空\]?$/, '[空]').replace(/([\u4e00-\u9fff])(\d+级)$/, '$1($2)')
        return { label: field, value, end }
    }
    return { label, value, end }
}

export function gearDetails(source: GearLine[], slot: GearSlot) {
    const rules = gearRules(slot)
    const lines = source.map((line) => ({ ...line, text: normalize(line.text), alternate: normalize(line.alternate) }))
    const details: string[] = []
    const melt: ReturnType<typeof meltFields> = []
    let section: '属性' | '跳过' | '套装效果' | '熔炼' = '属性'
    for (let index = 0; index < lines.length; index++) {
        const { text, alternate } = lines[index]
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
        const effect = readEffect(lines, index, rules)
        if (effect) {
            index = effect.end
            if (effect.value) details.push(effect.label + '：' + effect.value)
            // 灵饰只记录钟灵石与等级，跳过单件加成和套装属性。
            if (rules.spirit) break
            section = effect.label === '套装效果' && !effect.value ? '套装效果' : '属性'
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
