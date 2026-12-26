import type { HabitGoal } from '../../../contracts/habits'
import { activeLocale, t } from '../../../localization'
import { habitAmount, habitPeriodLabel } from './habits'
import { weekOrder } from './habit-plan'

export function weekdays() {
    return weekOrder.map((value) => ({
        value,
        label: new Date(2023, 0, value + 1).toLocaleDateString(activeLocale.value, { weekday: 'short' }),
    }))
}
export function planSchedule(goal: HabitGoal) {
    return weekdays()
        .filter((day) => goal.plan.weekdays.includes(day.value))
        .map((day) => day.label)
        .join(' · ')
}
export function goalLabel(goal: HabitGoal) {
    return t('habits.goal', { period: habitPeriodLabel(goal.period), amount: habitAmount(goal.unit, goal.target) })
}
export function planMarkdown(goal: HabitGoal) {
    const schedule = planSchedule(goal)
    const activities = goal.plan.activities ?? []
    const escape = (text: string) => text.replace(/[\\`*_{}[\]()<>#+.!|~-]/g, '\\$&')
    return [
        '# ' + escape(goal.title),
        goalLabel(goal) + '　·　' + schedule,
        '## ' + t('habits.routine'),
        activities.length ? activities.map((name) => '- ' + escape(name)).join('\n') : t('habits.routineText'),
        '## ' + t('habits.reflection'),
        t('habits.reflectionText'),
    ].join('\n\n')
}
