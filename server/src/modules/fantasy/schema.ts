import { z } from 'zod'

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/)
const text = (limit = 60) => z.string().refine((v) => !v.includes('\0') && [...v].length <= limit)
const name = text(80).refine((v) => v !== '' && v.trim() === v)
const uint = z.int().nonnegative()
const positive = z.int().positive()
const revision = positive.max(0xffffffff)
const day = z.iso.date()
const direction = z.enum(['income', 'expense'])
const currency = z.enum(['coin', 'cny'])
const asset = z.strictObject({
    name,
    details: text(1000),
    assetId: id.optional(),
    level: uint.max(200).optional(),
    slot: z
        .enum([
            'weapon',
            'helmet',
            'armor',
            'necklace',
            'belt',
            'shoes',
            'ring',
            'earring',
            'bracelet',
            'pendant',
            'jade-yin',
            'jade-yang',
        ])
        .optional(),
    portrait: id.optional(),
    skills: z.array(name).max(40).optional(),
})
const metric = z.strictObject({
    group: z.enum(['attributes', 'training', 'pet-training', 'school-skills', 'life-skills', 'story-skills']),
    name,
})
// 穿戴时即确定资产身份。独立入仓的物品可用入仓编号作为第一次穿戴的标识。
const equipped = asset.extend({ assetId: id }).refine((a) => !a.portrait && !a.skills?.length)
const companion = asset
    .extend({ assetId: id })
    .refine((a) => !a.slot && new Set(a.skills).size === (a.skills?.length ?? 0))
const profile = z.strictObject({
    revision,
    savedAt: text(40).refine((s) => s.length > 0),
    draft: z
        .strictObject({
            id,
            name,
            server: text(),
            school: text(),
            gameId: z
                .string()
                .regex(/^[1-9]\d{0,19}$/)
                .optional(),
            guild: name.optional(),
            level: positive.max(200).nullish(),
            metrics: z.array(metric.extend({ value: uint })).max(150),
            equipment: z.array(equipped).max(30),
            pets: z.array(companion).max(30),
        })
        .refine(({ equipment, pets }) => {
            const assets = [...equipment, ...pets]
            return new Set(assets.map((a) => a.assetId)).size === assets.length
        }),
})
const goal = { id, name, memberIds: z.array(id).max(100) }
const target = { target: positive, metric: metric.nullish() }
const warehouse = z.strictObject({ id, revision, group: z.enum(['equipment', 'pets']), server: text(), asset })
const market = { name, category: name, server: name, currency }
const quick = z.strictObject({
    name,
    unitCoins: positive,
    quantity: positive,
    roleId: id.optional(),
    splitRoleIds: z.array(id).min(2).max(20).optional(),
})
const cardPrice = positive.max(1000000000)
const device = z.string().regex(/^[a-f0-9]{32}$/)
const models = {
    profile,
    history: profile,
    order: z.strictObject({
        ids: z
            .array(id)
            .max(100)
            .refine((ids) => new Set(ids).size === ids.length),
    }),
    goal: z
        .discriminatedUnion('kind', [
            z.strictObject({
                ...goal,
                kind: z.literal('manual'),
                category: z.enum(['money', 'gear']).optional(),
                unit: text(),
                targetHundredths: positive.max(99999999999),
            }),
            z.strictObject({ ...goal, kind: z.literal('character'), ...target }),
            z.strictObject({
                ...goal,
                kind: z.literal('combo'),
                items: z
                    .array(z.strictObject({ characterId: id, ...target }))
                    .min(2)
                    .max(150),
            }),
        ])
        .refine((v) => {
            const members = new Set(v.memberIds)
            if (members.size !== v.memberIds.length) return false
            if (v.kind === 'manual') {
                if (v.category === 'gear') return v.unit === '件'
                if (v.category === 'money') return ['元', '万'].includes(v.unit)
                return v.unit.length > 0 && v.unit.trim() === v.unit
            }
            if (v.kind === 'character') return members.size > 0 && (!!v.metric || v.target <= 200)
            const unique = new Set<string>()
            const assigned = new Set<string>()
            for (const item of v.items) {
                if (!members.has(item.characterId) || (!item.metric && item.target > 200)) return false
                assigned.add(item.characterId)
                unique.add(JSON.stringify([item.characterId, item.metric?.group, item.metric?.name]))
            }
            return unique.size === v.items.length && assigned.size === members.size
        }),
    adjustment: z.strictObject({
        id,
        goalId: id,
        deltaHundredths: z.int().refine((v) => v !== 0 && Math.abs(v) <= 99999999999),
        note: text(250),
        occurredOn: day,
    }),
    warehouse,
    account: z
        .strictObject({
            id,
            day,
            name,
            category: name,
            currency,
            direction,
            amount: positive,
            fee: uint,
            channel: text(80),
            note: text(500),
            stock: z.strictObject({ id, quantity: positive.max(999999999) }).optional(),
            warehouse: warehouse.optional(),
            voided: z.boolean().optional(),
            revision: uint.optional(),
            characterId: id.optional(),
        })
        .refine(
            (v) =>
                v.fee < v.amount &&
                (!v.fee || (v.currency === 'cny' && v.direction === 'income')) &&
                !(v.stock && v.warehouse) &&
                (!v.warehouse || (v.direction === 'income' && v.warehouse.asset.name === v.name)),
        ),
    price: z.strictObject({
        id,
        day,
        ...market,
        amount: positive,
        note: text(500),
        time: z
            .string()
            .regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/)
            .optional(),
    }),
    item: z.strictObject({ ...market, iconId: z.union([id, z.literal('')]) }),
    stock: z.strictObject({
        id,
        name,
        category: name,
        quantity: uint.max(999999999),
        owner: z.union([id, z.literal('')]),
    }),
    movement: z.strictObject({
        id,
        itemId: id,
        previousOwner: id.optional(),
        characterId: id.optional(),
        day: day.optional(),
        name,
        category: name,
        delta: z.int().min(-999999999).max(999999999),
    }),
    earning: z
        .strictObject({
            id,
            occurredOn: day,
            direction,
            amountCoins: positive,
            note: text(500),
            recordedAt: uint.max(253402300799999).optional(),
            revision: uint.optional(),
            quick: quick.optional(),
            presetId: id.optional(),
        })
        .refine(
            (v) => (!v.presetId || v.quick) && (!v.quick || v.quick.quantity * v.quick.unitCoins === v.amountCoins),
        ),
    preset: z.strictObject({ id, name, unitCoins: positive }),
    role: z.strictObject({ id, name }),
    link: z.strictObject({ roleId: id, characterId: id }),
    card: z.strictObject({ unitCoins: cardPrice }),
    timer: z.strictObject({
        id,
        roleId: id,
        device,
        occurredOn: day,
        startedAt: uint.max(253402300799999),
        unitCoins: cardPrice,
        unbilled: z.boolean(),
    }),
    session: z
        .strictObject({
            id,
            roleId: id,
            occurredOn: day,
            startedAt: uint.nullable(),
            seconds: uint,
            unitCoins: cardPrice,
            costCoins: uint,
            unbilled: z.boolean().optional(),
            automatic: z.boolean().optional(),
            lastSeen: uint.optional(),
        })
        .refine(
            (v) =>
                (v.startedAt !== null || (v.seconds >= 60 && v.seconds <= 86400 && v.seconds % 60 === 0)) &&
                (!v.automatic || (v.startedAt !== null && v.lastSeen !== undefined)) &&
                (v.lastSeen === undefined || (v.automatic && v.startedAt !== null && v.lastSeen >= v.startedAt)) &&
                BigInt(v.costCoins) === (v.unbilled ? 0n : (BigInt(v.seconds) * BigInt(v.unitCoins) + 300n) / 600n),
        ),
}
export type Kind = keyof typeof models
export type Change = { kind: Kind; id: string; base: number; value: Record<string, unknown> | null }
export const recordKey = (kind: Kind, id: string) => kind + ':' + id
export const marketKey = (v: Record<string, unknown>) => JSON.stringify([v.name, v.category, v.server, v.currency])
const seq = uint.max(0xffffffff)
const change = z
    .strictObject({
        kind: z.enum(Object.keys(models) as [Kind, ...Kind[]]),
        id: z.string().min(1).max(1500),
        base: seq,
        value: z.record(z.string(), z.unknown()).nullable(),
    })
    .refine(({ kind, id: key, value: v }) => {
        if (v === null) return kind === 'item' || /^[\w-]{1,64}(:[\w-]{1,64})?$/.test(key)
        if (!models[kind].safeParse(v).success) return false
        switch (kind) {
            case 'profile':
            case 'history':
                return key === (v.draft as { id: string }).id + (kind === 'history' ? ':' + v.revision : '')
            case 'adjustment':
                return key === v.goalId + ':' + v.id
            case 'item':
                return key === marketKey(v)
            case 'timer':
            case 'link':
                return key === v.roleId
            case 'order':
                return key === 'roster'
            case 'card':
                return key === 'price'
            default:
                return key === v.id
        }
    })
export const pull = z.strictObject({ pull: z.strictObject({ since: seq, through: seq.optional() }) })
export const send = z.strictObject({
    send: z.strictObject({
        operation: z.uuid(),
        device: device.optional(),
        since: seq,
        changes: z
            .array(change)
            .min(1)
            .max(10000)
            .refine((list) => new Set(list.map((c) => recordKey(c.kind, c.id))).size === list.length),
    }),
})
