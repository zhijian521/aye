import catalog from './icon-catalog/schools.json' with { type: 'json' }

const schoolSkills = new Map(catalog.schools.map(({ name, skills }) => [name, new Set(skills)]))
export const schoolNames = [...schoolSkills.keys()]

export function schoolHasSkill(school: string, name: string) {
    return schoolSkills.get(school)?.has(name)
}
