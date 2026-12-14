import catalog from './icon-catalog/schools.json' with { type: 'json' }

const schoolSkills = new Map(catalog.schools.map(({ name, skills }) => [name, new Set(skills)]))
export const schoolNames = [...schoolSkills.keys()]

export function schoolEmblem(school: string, icons: ReadonlyMap<string, string>) {
  for (const name of schoolSkills.get(school) ?? []) {
    if (icons.has(name)) return icons.get(name)
  }
}

export function schoolHasSkill(school: string, name: string) {
  return schoolSkills.get(school)?.has(name)
}
