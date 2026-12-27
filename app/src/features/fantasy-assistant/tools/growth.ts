import data from './level-costs.json' with { type: 'json' }

const { role, schoolSkill, petLevel, qianYuanDan, qianNengGuo, lifeSkill, cultivation, gem, petScene, menpai } = data
const attack = cultivation.types.find(({ id }) => id === 1)!
const expForFruit = (count: number) => qianNengGuo.exp[count] * 10_000
export const growthSource = { date: data.capturedAt, url: data.source }
export const growthOptions = [
    { value: 'role', label: '人物升级' },
    { value: 'role-exp', label: '经验可升等级' },
    { value: 'school', label: '师门技能' },
    { value: 'pet-level', label: '召唤兽升级' },
    { value: 'pet-scene', label: '召唤兽满经验场景' },
    { value: 'pet-cultivation', label: '召唤兽修炼' },
    { value: 'dan', label: '乾元丹' },
    { value: 'fruit', label: '潜能果' },
    { value: 'transfer', label: '转门派' },
    { value: 'convention', label: '人物上限' },
    { value: 'quota', label: '商会免税' },
    ...cultivation.types.map(({ id, name }) => ({ value: `cultivation-${id}`, label: name })),
    ...lifeSkill.skills.map(({ id, name }) => ({ value: `life-${id}`, label: name })),
    ...gem.types.map(({ id, name }) => ({ value: `gem-${id}`, label: `${name}合成` })),
]

interface Input {
    label: string
    min: number
    max: number
    optional?: boolean
}
type Result = [label: string, value: number | string]
export class GrowthInputError extends Error {
    constructor(
        readonly index: number,
        message: string,
    ) {
        super(message)
    }
}
const sum = (values: readonly number[], start: number, end: number) =>
    values.slice(start, end).reduce((a, b) => a + b, 0)
const range = (max: number, min = 0, unit = '等级'): Input[] => [
    { label: `当前${unit}`, min, max },
    { label: `目标${unit}`, min, max },
]
const large = 1_000_000_000_000_000
const expCost = (exp: number): Result => ['所需经验', exp]
const coinCost = (cash: number): Result => ['所需梦幻币', cash]
const withCash = (table: { exp: number[]; cash: number[] }, a: number, b: number): Result[] => [
    expCost(sum(table.exp, a, b)),
    coinCost(sum(table.cash, a, b)),
]

export function growthCalculator(
    option: string,
    ascended = false,
): { fields: Input[]; results: (values: number[]) => Result[]; ordered?: boolean } {
    const [kind, id] = option.split('-')
    if (kind === 'cultivation') {
        const type = cultivation.types.find((item) => String(item.id) === id)!
        return {
            fields: range(type.cap),
            ordered: true,
            results: ([a, b]) => {
                const target = type.levels[b - 1]
                const levels = type.levels.slice(a, b)
                return [
                    expCost(
                        sum(
                            levels.map(({ exp }) => exp),
                            0,
                            levels.length,
                        ),
                    ),
                    coinCost(
                        sum(
                            levels.map(({ cash }) => cash),
                            0,
                            levels.length,
                        ),
                    ),
                    [
                        '修炼资材',
                        sum(
                            levels.map(({ material }) => material),
                            0,
                            levels.length,
                        ),
                    ],
                    ['帮贡门槛', target.bond],
                    ['人物等级门槛', target.minRoleLevel],
                ]
            },
        }
    }
    if (kind === 'life') {
        const skill = lifeSkill.skills.find((item) => String(item.id) === id)!
        return {
            fields: range(skill.cap),
            ordered: true,
            results: ([a, b]) => [
                ...withCash(lifeSkill.curves[skill.curve], a, b),
                ['帮贡门槛', b * 5],
                ['消耗帮贡', (b * (b + 1) - a * (a + 1)) / 2],
            ],
        }
    }
    if (kind === 'gem') {
        const type = gem.types.find((item) => item.id === id)!
        return {
            fields: [
                { label: '目标等级', min: 1, max: type.cap },
                { label: '一级单价（梦幻币）', min: 0, max: 1_000_000_000, optional: true },
            ],
            results: ([level, price]) => {
                const total = type.divisor ** (level - 1)
                return [['一级原料数量', total], ...(price === undefined ? [] : [coinCost(total * price)])]
            },
        }
    }
    switch (option) {
        case 'role-exp':
            return {
                fields: [
                    { label: '人物等级', min: 0, max: role.cap },
                    { label: '可用经验', min: 0, max: large },
                ],
                results: ([level, left]) => {
                    while (level < role.cap && left >= role.exp[level]) left -= role.exp[level++]
                    return [
                        ['可到达等级', level],
                        ['剩余经验', left],
                    ]
                },
            }
        case 'school':
            return { fields: range(schoolSkill.cap), ordered: true, results: ([a, b]) => withCash(schoolSkill, a, b) }
        case 'pet-level':
            return {
                fields: range(petLevel.cap, 1),
                ordered: true,
                results: ([a, b]) => {
                    let dew = 0
                    for (let level = a; level < b; level++)
                        dew += ((level + 1) * (level < 150 ? 1 : level < 155 ? 2 : 3)) / 20
                    return [expCost(sum(petLevel.exp, a - 1, b - 1)), ['估算月华露', Math.ceil(dew)]]
                },
            }
        case 'pet-scene':
            return {
                fields: [{ label: '召唤兽等级', min: 0, max: petLevel.cap }],
                results: ([level]) => {
                    const items = petScene.items.filter(({ min, max }) => min <= level && level <= max)
                    return items.length
                        ? items.map(({ name, exp }) => [name, exp])
                        : [['满经验场景', '快照未收录此等级']]
                },
            }
        case 'pet-cultivation':
            return {
                fields: range(attack.cap),
                ordered: true,
                results: ([a, b]) => {
                    const exp = sum(
                        attack.levels.map((level) => level.exp),
                        a,
                        b,
                    )
                    return [
                        expCost(exp),
                        ['100 环估算轮数', Math.ceil(exp / 760)],
                        ['人物等级门槛', Math.max(b * 5 + 20, 65)],
                    ]
                },
            }
        case 'dan':
            return {
                fields: range(qianYuanDan.cap, 0, '乾元丹数量'),
                ordered: true,
                results: ([a, b]) => withCash(qianYuanDan, a, b),
            }
        case 'fruit':
            return {
                fields: range(qianNengGuo.cap, 0, '潜能果数量'),
                ordered: true,
                results: ([a, b]) => [expCost(sum(qianNengGuo.exp, a + 1, b + 1) * 10_000)],
            }
        case 'transfer': {
            const fields: Input[] = [
                { label: '人物等级', min: ascended ? 129 : menpai.min, max: menpai.max },
                { label: '人物总经验', min: 0, max: large },
            ]
            if (ascended) fields.push({ label: '飞升后已有潜能果', min: 0, max: qianNengGuo.cap })
            return {
                fields,
                results: ([level, total, owned]) => {
                    const exp = Math.min(
                        1_000_000_000,
                        Math.floor(120 * level ** 3 + menpai.levelExp[level - menpai.min] / 5 + total / 50),
                    )
                    if (!ascended) return [expCost(exp)]
                    let count = 0
                    let remaining = exp
                    while (remaining > 0 && count < owned) remaining -= expForFruit(owned - count++)
                    if (remaining > 0) {
                        remaining = exp
                        count = 0
                        while (remaining > 0 && count < qianNengGuo.cap) remaining -= expForFruit(++count)
                    }
                    return [expCost(exp), ['潜能果数量', count], ['需补潜能果', Math.max(0, count - owned)]]
                },
            }
        }
        case 'convention':
            return {
                fields: [{ label: '人物等级', min: 0, max: role.cap }],
                results: ([level]) => [
                    ['师门技能上限参考', level > 19 ? Math.floor((level * 4) / 5 - 10) : '不适用'],
                    ['携带梦幻币上限', Math.min(level ** 2 * 2000 + 10_000, 30_000_000)],
                ],
            }
        case 'quota':
            return {
                fields: [
                    { label: '商业指数', min: 0, max: 10_000 },
                    { label: '店铺间数', min: 1, max: 100 },
                ],
                results: ([index, shops]) => [['免税营业额（梦幻币）', index * shops * 1000]],
            }
        default:
            return { fields: range(role.cap), ordered: true, results: ([a, b]) => [expCost(sum(role.exp, a, b))] }
    }
}

export function calculateGrowth(calculator: ReturnType<typeof growthCalculator>, entries: readonly string[]) {
    const numbers = calculator.fields.map(({ label, min, max, optional }, index) => {
        const input = entries[index]?.trim() ?? ''
        if (!input) {
            if (optional) return undefined
            throw new GrowthInputError(index, `请填写${label}。`)
        }
        const value = Number(input)
        if (!/^\d+$/.test(input) || !Number.isSafeInteger(value) || value < min || value > max) {
            throw new GrowthInputError(index, `${label}必须为 ${min} 至 ${max} 的整数。`)
        }
        return value
    })
    if (calculator.ordered && numbers[1]! <= numbers[0]!) throw new GrowthInputError(1, '目标必须大于当前值。')
    return calculator.results(numbers as number[])
}
