import { isDeepStrictEqual } from 'node:util'
import { ApiError } from '../../security.js'
import { marketKey, recordKey, type Change, type Kind } from './schema.js'

export function invalid(): never {
    throw new ApiError(409, '关联记录不一致，请核对本机与云端资料。', 'fantasy_inconsistent')
}

// 只为涉及的业务加载相应关联记录，成长历史和收益明细不参与全表扫描。
const groups: Kind[][] = [
    ['goal', 'adjustment'],
    ['profile', 'warehouse', 'account', 'stock', 'movement'],
    ['price', 'item'],
    ['role', 'link', 'session', 'timer'],
    ['preset'],
]
export function dependencies(changes: Change[]) {
    const changed = new Set(changes.map((c) => c.kind))
    const result = new Set<Kind>()
    for (const group of groups) if (group.some((k) => changed.has(k))) for (const k of group) result.add(k)
    if (changed.has('history') || changed.has('goal') || changed.has('link')) result.add('profile')
    if (changed.has('earning')) result.add('role')
    // 删除父项时必须同时校验引用它的记录，不能依赖客户端级联。
    if (changes.some((c) => c.kind === 'role' && c.value === null)) result.add('earning')
    if (changes.some((c) => c.kind === 'profile' && c.value === null)) {
        for (const kind of ['history', 'link', 'goal', 'role', 'adjustment'] as const) result.add(kind)
    }
    return [...result]
}

export function check(changes: Change[], stored: Change[]) {
    const state = new Map<string, NonNullable<Change['value']>>()
    for (const { kind, id, value } of [...stored, ...changes]) {
        const key = recordKey(kind, id)
        if (value) state.set(key, value)
        else state.delete(key)
    }
    const get = (kind: Kind, id: unknown) => state.get(recordKey(kind, String(id)))
    const all = (kind: Kind) => [...state].filter(([key]) => key.startsWith(kind + ':')).map(([, v]) => v)
    if (all('profile').length > 100 || all('goal').length > 100) invalid()
    const counts = new Map<unknown, number>()
    for (const row of all('adjustment')) {
        const n = (counts.get(row.goalId) ?? 0) + 1
        if (get('goal', row.goalId)?.kind !== 'manual' || n > 200) invalid()
        counts.set(row.goalId, n)
    }
    for (const row of all('price')) if (!get('item', marketKey(row))) invalid()
    for (const c of changes) {
        if (c.value !== null) continue
        if (
            c.kind === 'profile' &&
            (all('link').some((v) => v.characterId === c.id) ||
                all('goal').some((v) => (v.memberIds as string[]).includes(c.id)) ||
                all('history').some((v) => (v.draft as { id: string }).id === c.id))
        )
            invalid()
        if (
            c.kind === 'role' &&
            all('earning').some((v) => {
                const q = v.quick as { roleId?: string; splitRoleIds?: string[] } | undefined
                return q?.roleId === c.id || q?.splitRoleIds?.includes(c.id)
            })
        )
            invalid()
    }
    for (const { kind, value } of changes) {
        if (!value) continue
        if (kind === 'link' && !get('profile', value.characterId)) invalid()
        if (kind === 'goal' && (value.memberIds as string[]).some((id) => !get('profile', id))) invalid()
        if (kind === 'profile') {
            const history = get('history', (value.draft as { id: string }).id + ':' + value.revision)
            if (history && !isDeepStrictEqual(history, value)) invalid()
        }
        if (kind === 'history') {
            const profile = get('profile', (value.draft as { id: string }).id)
            if (!profile || Number(profile.revision) < Number(value.revision)) invalid()
            if (profile.revision === value.revision && !isDeepStrictEqual(profile, value)) invalid()
        }
        if (kind === 'earning' && value.quick) {
            const q = value.quick as { roleId?: string; splitRoleIds?: string[] }
            const roles = q.splitRoleIds ?? (q.roleId ? [q.roleId] : [])
            if (
                (q.roleId && q.splitRoleIds) ||
                new Set(roles).size !== roles.length ||
                roles.some((r) => !get('role', r))
            )
                invalid()
        }
    }
    for (const [kind, field] of [
        ['role', 'name'],
        ['preset', 'name'],
        ['link', 'characterId'],
    ] as const) {
        const keys = all(kind).map((row) => row[field])
        if (new Set(keys).size !== keys.length) invalid()
    }
    for (const v of [...all('link'), ...all('session')]) if (!get('role', v.roleId)) invalid()
    const intervals = all('session')
        .filter((v) => v.startedAt !== null && v.seconds !== 0)
        .sort((a, b) => Number(a.startedAt) - Number(b.startedAt))
    const ends = new Map<unknown, number>()
    for (const v of intervals) {
        if ((ends.get(v.roleId) ?? 0) > Number(v.startedAt)) invalid()
        ends.set(v.roleId, Number(v.startedAt) + Number(v.seconds) * 1000)
    }
    const activeIds = new Set<unknown>()
    for (const timer of all('timer')) {
        if (
            !get('role', timer.roleId) ||
            get('session', timer.id) ||
            activeIds.has(timer.id) ||
            (ends.get(timer.roleId) ?? 0) > Number(timer.startedAt)
        )
            invalid()
        activeIds.add(timer.id)
    }
    // 同角色交接必须同时结算上一段，复用其时间、单价和计费状态。
    for (const change of changes.filter((c) => c.kind === 'timer')) {
        const old = stored.find((c) => c.kind === 'timer' && c.id === change.id)?.value
        if (!old) continue
        const closed = get('session', old.id)
        if (
            !closed ||
            closed.roleId !== old.roleId ||
            closed.startedAt !== old.startedAt ||
            closed.occurredOn !== old.occurredOn ||
            closed.unitCoins !== old.unitCoins ||
            !!closed.unbilled !== old.unbilled
        )
            invalid()
    }
    const assets = new Set<string>()
    function own(asset: { assetId?: string }, fallback?: string) {
        const key = asset.assetId ?? fallback
        if (key && assets.has(key)) invalid()
        if (key) assets.add(key)
    }
    for (const row of all('profile')) {
        const draft = row.draft as { equipment: { assetId?: string }[]; pets: { assetId?: string }[] }
        for (const a of [...draft.equipment, ...draft.pets]) own(a)
    }
    for (const v of all('warehouse')) own(v.asset as { assetId?: string }, String(v.id))
    const balances = new Map<unknown, bigint>()
    const names = new Set<string>()
    for (const v of all('stock')) {
        const key = JSON.stringify([v.name, v.category, v.owner])
        if (names.has(key) || (v.owner && !get('profile', v.owner))) invalid()
        names.add(key)
        balances.set(v.id, BigInt(Number(v.quantity)))
    }
    function subtract(row: Record<string, unknown>, id: unknown, amount: number) {
        const item = get('stock', id)
        if (!item || item.name !== row.name || item.category !== row.category) invalid()
        balances.set(id, balances.get(id)! - BigInt(amount))
    }
    for (const v of all('movement')) subtract(v, v.itemId, Number(v.delta))
    const sold = new Set<string>()
    for (const row of all('account')) {
        if (row.voided) continue
        if (row.characterId && !get('profile', row.characterId)) invalid()
        if (row.warehouse) {
            const sale = row.warehouse as { id: string; asset: { assetId?: string } }
            if (get('warehouse', sale.id) || sold.has(sale.id)) invalid()
            sold.add(sale.id)
            own(sale.asset, sale.id)
        }
        if (row.stock) {
            const trade = row.stock as { id: string; quantity: number }
            subtract(row, trade.id, row.direction === 'income' ? -trade.quantity : trade.quantity)
        }
    }
    if ([...balances.values()].some((n) => n !== 0n)) invalid()
}
