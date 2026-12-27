import type { CharacterMetric } from '../../../contracts/characters'
import { t } from '../../../localization'
import rules from './icon-catalog/character-rules.json' with { type: 'json' }
import skills from './icon-catalog/skills.json' with { type: 'json' }
import schools from './icon-catalog/schools.json' with { type: 'json' }
import costs from '../tools/level-costs.json' with { type: 'json' }

export type Group = CharacterMetric['group']
export type MetricKey = Pick<CharacterMetric, 'group' | 'name'>
export type MetricInput = MetricKey & { value: string | number; custom?: boolean }
export const metricPanes = {
    attributes: 'attrs',
    'school-skills': 'school',
    'life-skills': 'assist',
    'story-skills': 'assist',
    training: 'training',
    'pet-training': 'training',
} satisfies Record<Group, string>

const attributeSections = rules.attributes.map(({ labels }) => [...labels])
export const experienceFields = ['人物经验', '升级所需经验'].map((name) => ({ group: 'attributes', name }) as const)

export function formatExperience(value?: string | number) {
    if (value == null || value === '') return '—'
    return t('fantasy.metrics.tenThousands', { amount: Math.floor(Number(value) / 10_000) })
}

const catalog = {
    attributes: [...attributeSections.flat(), ...experienceFields.map((field) => field.name)],
    training: rules.trainings[0].rows.map((row) => row.name),
    'pet-training': rules.trainings[1].rows.map((row) => row.name),
    'life-skills': skills.life,
    'story-skills': skills.story,
}

export function metricNames(group: Group, school: string) {
    return group === 'school-skills'
        ? (schools.schools.find((s) => s.name === school.trim())?.skills ?? [])
        : catalog[group]
}

export function metricSections(group: Group, school: string) {
    return group === 'attributes' ? attributeSections : [metricNames(group, school)]
}

export function metricLimit({ group, name }: MetricKey) {
    const key = name.trim()
    if (group === 'school-skills') return schools.cap
    if (group === 'life-skills') return costs.lifeSkill.skills.find((s) => s.name === key)?.cap ?? 999_999_999
    if (group === 'training') return costs.cultivation.types.find((s) => s.name === key)?.cap ?? 999_999_999
    if (group === 'pet-training' && catalog[group].includes(key)) {
        return key === '育兽术'
            ? rules.trainings[1].rows.find((row) => row.name === key)!.cap
            : costs.cultivation.types[0].cap
    }
    return 999_999_999
}

export function metricKey({ group, name }: MetricKey) {
    return `${group}:${name.trim()}`
}

export function setMetric(metrics: MetricInput[], field: MetricKey, value: string | number) {
    const index = metrics.findIndex((item) => metricKey(item) === metricKey(field))
    if (index >= 0) {
        if (value === '') metrics.splice(index, 1)
        else metrics[index].value = value
    } else if (value !== '') metrics.push({ group: field.group, name: field.name, value })
}
