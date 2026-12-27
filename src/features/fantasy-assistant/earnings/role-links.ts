import type { PointCardMonth, PointCardRole } from '../../../contracts/earnings'
import { t } from '../../../localization'
import { orderedByCharacter } from '../characters/roster'

export function ledgerRoles(data: PointCardMonth, spaceId?: string): PointCardRole[] {
    const links = new Set(data.roleLinks?.map((link) => link.roleId))
    const profiles = orderedByCharacter([...(data.profiles ?? [])], (p) => p.id, spaceId)
    const ids = new Map(data.roleLinks?.map((link) => [link.characterId, link.roleId]))
    const roster = profiles
        .map((profile) => ({
            id: ids.get(profile.id) ?? profile.roleId,
            name: profile.name,
        }))
        .filter((role) => role.id)
    const current = new Set(roster.map((role) => role.id))
    // 旧账本行留给历史筛选和结束计时，不按昵称推断归属。
    const history = data.roles
        .filter((role) => !current.has(role.id))
        .map((role) => {
            if (data.profiles === undefined) return role
            const suffix = !data.profiles
                ? ''
                : ' · ' + t(links.has(role.id) ? 'fantasy.link.missing' : 'fantasy.ledger.historical')
            return { id: role.id, name: role.name + suffix, unavailable: true }
        })
    const rows = [...roster, ...history]
    const taken = new Set<string>()
    const reserved = new Set(rows.map((row) => row.name))
    return rows.map((row) => {
        const base = row.name
        let name = base
        for (let n = 2; taken.has(name) || (name !== row.name && reserved.has(name)); n++) {
            name = `${base} #${n}`
        }
        taken.add(name)
        return name === row.name ? row : { ...row, name }
    })
}
