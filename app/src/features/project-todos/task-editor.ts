import type { MessageKey } from '../../localization'
import type { ProjectTask, TodoProject } from '../../contracts/project-todos'

const fields = {
    title: 'todos.fieldTitle',
    description: 'todos.fieldDescription',
    date: 'todos.taskDate',
    checklist: 'todos.checklist',
    link: 'todos.link',
} as const

export function editableTaskFields(task: ProjectTask) {
    return {
        title: task.title,
        description: task.description,
        date: task.dueDate ?? '',
        checklist: task.plan?.checklist.map(({ id, title, completed }) => ({ id, title, completed })) ?? [],
        link: task.plan?.link ?? '',
    }
}

type EditableTaskFields = ReturnType<typeof editableTaskFields>

function mergeFields<T extends object>(base: T, draft: T, latest: T, labels: Record<keyof T, MessageKey>) {
    const conflicts: MessageKey[] = []
    function merge<K extends keyof T>(key: K): T[K] {
        const same = (a: T[K], b: T[K]) => JSON.stringify(a) === JSON.stringify(b)
        if (same(draft[key], base[key])) return latest[key]
        if (!same(latest[key], base[key]) && !same(draft[key], latest[key])) conflicts.push(labels[key])
        return draft[key]
    }
    const merged = { ...draft }
    for (const key of Object.keys(labels) as (keyof T)[]) merged[key] = merge(key)
    return { merged, conflicts }
}

export function mergeTaskFields(base: EditableTaskFields, draft: EditableTaskFields, latest: EditableTaskFields) {
    return mergeFields(base, draft, latest, fields)
}

export function editableProjectFields(project: TodoProject) {
    return { title: project.title, description: project.description ?? '', dueDate: project.dueDate ?? '' }
}

type EditableProjectFields = ReturnType<typeof editableProjectFields>

export function mergeProjectFields(
    base: EditableProjectFields,
    draft: EditableProjectFields,
    latest: EditableProjectFields,
) {
    return mergeFields(base, draft, latest, {
        title: 'todos.projectName',
        description: 'todos.fieldProjectDescription',
        dueDate: 'todos.fieldProjectDue',
    })
}
