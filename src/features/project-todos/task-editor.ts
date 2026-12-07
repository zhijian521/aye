import type { ProjectTask, TodoProject } from '../../contracts/project-todos'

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

function mergeFields<T extends object>(base: T, draft: T, latest: T, labels: Record<keyof T, string>) {
  const conflicts: string[] = []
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

export function mergeProjectFields(base: EditableProjectFields, draft: EditableProjectFields, latest: EditableProjectFields) {
  return mergeFields(base, draft, latest, { title: '项目名称', description: '项目说明', dueDate: '项目截止日期' })
}
