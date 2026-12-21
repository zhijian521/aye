import type { PointCardMonth, PointCardRole } from '../../../contracts/earnings'
import { t } from '../../../localization'

export function ledgerRoles(data: PointCardMonth): PointCardRole[] {
  const links = new Map(data.roleLinks?.map(link => [link.roleId, link.characterId]))
  const profiles = data.profiles ?? []
  const rows = data.roles.map(role => {
    const id = links.get(role.id)
    if (!id) return role
    const profile = profiles.find(p => p.id === id)
    if (!data.profiles) return { id: role.id, name: role.name, unavailable: true }
    if (!profile) return { id: role.id, name: `${role.name} · ${t('fantasy.link.missing')}`, unavailable: true }
    return { id: role.id, name: profile.name }
  })
  // 档案名可能与未关联的账本别名相同，最终列表中的每个操作入口都要能区分。
  const linkedNames = new Set(rows.filter(row => links.has(row.id)).map(row => row.name))
  const taken = new Set<string>()
  const reserved = new Set(rows.map(row => row.name))
  return rows.map(row => {
    const base = !links.has(row.id) && linkedNames.has(row.name)
      ? [row.name, t('fantasy.link.pending')].join(' · ') : row.name
    let name = base
    for (let n = 2; taken.has(name) || (name !== row.name && reserved.has(name)); n++) {
      name = `${base} #${n}`
    }
    taken.add(name)
    return name === row.name ? row : { ...row, name }
  })
}
