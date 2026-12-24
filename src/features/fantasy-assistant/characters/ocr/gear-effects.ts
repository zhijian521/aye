import rules from '../icon-catalog/character-rules.json' with { type: 'json' }
import { schoolNames } from '../schools'
import names from './gear-effect-names.json' with { type: 'json' }

const { 钟灵石: stones, ...suits } = names
const suitGroups = Object.entries(suits)
const suitNames = [...new Set(Object.values(suits).flat())]
const suitAliases = new Map(Object.entries(rules.gear.suitAliases))

// 只计算漏字与错字，不能丢掉原图多出来的字去拼词。每个名称最多改两处。
function mistakes(read: string, name: string, limit: number): number {
    if (read === name) return 0
    if (!limit || read.length > name.length || name.length - read.length > limit) return Infinity
    let i = 0
    while (i < read.length && read[i] === name[i]) i++
    const tail = name.slice(i + 1)
    return (
        1 +
        Math.min(
            mistakes(read.slice(i), tail, limit - 1),
            i < read.length ? mistakes(read.slice(i + 1), tail, limit - 1) : Infinity,
        )
    )
}

function correct(word: string, choices: string[], alternate: string) {
    if (choices.includes(word)) return word
    // 双字特效（愤怒、暴怒）必须在同一行的另一轮识别中读全。
    if (alternate && choices.includes(alternate)) {
        const limit = alternate.length >= 4 ? 2 : 1
        if (mistakes(word, alternate, limit) <= limit) return alternate
    }
    if (word.length < 2 || !/^[\u4e00-\u9fff]+$/.test(word)) return
    let best = Infinity
    let match: string | undefined
    for (const name of choices) {
        if (name.length < 3 || name.includes('(')) continue
        // 四字词只剩两字时必须两字都读对，且不能只剩「之」等连接字和一个实义字。
        const limit = name.length >= 5 || (word.length === 2 && !word.includes('之')) ? 2 : 1
        const errors = mistakes(word, name, limit)
        if (errors > best || name.length - errors < 2) continue
        match = errors === best ? undefined : name
        best = errors
    }
    return match
}

// 「变身术之」等公共前缀只限定词库，不参与名称的命中字数。
function suitParts(value: string) {
    for (const [prefix, choices] of suitGroups) {
        if (value.startsWith(prefix))
            return { prefix, choices, word: value.slice(prefix.length).replace(/^[:·之]/, '') }
    }
    for (const [prefix, choices] of suitGroups) {
        for (const length of [prefix.length - 1, prefix.length]) {
            if (mistakes(value.slice(0, length), prefix, 1) === 1) return { prefix, choices, word: value.slice(length) }
        }
    }
    return { prefix: '', choices: suitNames, word: value }
}

const suitCount = /(?:\(\d+\/\d+\)|\d+\/\d+|\*\d+)$/

function suit(value: string, alternate: string) {
    const count = suitCount.exec(value)?.[0] ?? ''
    const title = value.slice(0, value.length - count.length)
    const alias = suitAliases.get(title)
    if (alias) return alias + count
    const { word, choices, prefix } = suitParts(title)
    const other = suitParts(alternate.replace(suitCount, ''))
    const match = correct(word, choices, other.prefix === prefix ? other.word : '')
    if (match) return prefix + match + count
}

export function gearEffect(label: string, value: string, alternate = '') {
    if (label === '套装' || label === '套装效果') return suit(value, alternate)
    if (label === '钟灵石') {
        if (!value.startsWith('宿敌')) return correct(value, stones, alternate)
        const school = correct(value.replace(/^宿敌[·•.]?/, ''), schoolNames, alternate.replace(/^宿敌[·•.]?/, ''))
        if (school) return '宿敌·' + school
    }
    if (label === '特技' || label === '奇袭特技') return correct(value, rules.gear.actives, alternate)
    if (label === '特效') {
        const parts = value.split(/[、,]|特效:/)
        if (parts.length === 1) return correct(value, rules.gear.specials, alternate)
        const other = alternate.split(/[、,]|特效:/)
        return parts
            .map((part, i) => correct(part, rules.gear.specials, other.length === parts.length ? other[i] : '') ?? part)
            .join('、')
    }
}
