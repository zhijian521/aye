import type { Habit, HabitRecord } from '../../../app/src/contracts/habits'

// Keep the SQLite append separate from the client, including when baseline and habits share objects.
export function installHabitEdits() {
    function apply(data: unknown, edit: unknown) {
        const copy = data as { version: number; habits: Habit[] }
        const { type, id, record } = edit as { type: string; id: string; record: HabitRecord }
        const goal = copy.habits.find((habit) => habit.id === id)
        if (type !== 'record' || !goal || goal.records.some((item) => item.id === record.id))
            throw new Error('unexpected check-in')
        return structuredClone({
            ...copy,
            version: copy.version + 1,
            habits: copy.habits.map((item) => (item === goal ? { ...item, records: [record, ...item.records] } : item)),
        })
    }
    if (typeof window !== 'undefined') Reflect.set(window, 'applyTestCheckIn', apply)
    return apply
}
