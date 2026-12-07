import type { ProjectTask } from '../../contracts/project-todos'

const fields = {
  title: '标题', description: '说明', dueDate: '截止日', plannedDate: '计划日', checklist: '检查项', link: '关联链接',
} as const

export function editableTaskFields(task: ProjectTask) {
  return {
    title: task.title, description: task.description, dueDate: task.dueDate ?? '',
    plannedDate: task.plan?.date ?? '', checklist: task.plan?.checklist.map(({ id, title, completed }) => ({ id, title, completed })) ?? [],
    link: task.plan?.link ?? '',
  }
}

type EditableTaskFields = ReturnType<typeof editableTaskFields>

export function mergeTaskFields(base: EditableTaskFields, draft: EditableTaskFields, latest: EditableTaskFields) {
  const conflicts: string[] = []
  function merge<K extends keyof EditableTaskFields>(key: K): EditableTaskFields[K] {
    const same = (a: EditableTaskFields[K], b: EditableTaskFields[K]) => JSON.stringify(a) === JSON.stringify(b)
    if (same(draft[key], base[key])) return latest[key]
    if (!same(latest[key], base[key]) && !same(draft[key], latest[key])) conflicts.push(fields[key])
    return draft[key]
  }
  const merged = {
    title: merge('title'), description: merge('description'), dueDate: merge('dueDate'),
    plannedDate: merge('plannedDate'), checklist: merge('checklist'), link: merge('link'),
  }
  return { merged, conflicts }
}
