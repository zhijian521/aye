import { onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'

import { activeWork, workError, type AgentProjects, type ProjectWork } from '../../contracts/agent-projects'
import type { AgentAccount } from '../../contracts/agent-provider'

export function createProjectWork(api: AgentProjects, account: Readonly<Ref<AgentAccount | null>>,
  session: Readonly<Ref<number>>, enabled: Readonly<Ref<boolean>>) {
  const works = ref<ProjectWork[]>([])
  const selectedId = ref('')
  const sidebarSelection = shallowRef<{ id: string; draft?: string }>()
  const submitting = ref(false)
  const error = ref<ReturnType<typeof workError>>()
  let generation = 0
  let revision = 0
  let selectionVersion = 0
  let autoSelect = true

  function select(id: string) {
    ++selectionVersion
    autoSelect = false
    selectedId.value = id
    error.value = undefined
  }

  function selectFromSidebar(id: string, draft?: string) {
    select(id)
    sidebarSelection.value = { id, draft }
  }

  async function update(action: () => Promise<ProjectWork>, starting = false) {
    if (submitting.value) return
    const scope = generation
    const currentSelection = selectionVersion
    ++revision
    submitting.value = true
    error.value = undefined
    try {
      const work = await action()
      if (scope !== generation) return
      ++revision
      const index = works.value.findIndex(item => item.id === work.id)
      if (index === -1) works.value = [work, ...works.value]
      else works.value = works.value.map(item => item.id === work.id ? work : item)
      if (starting && selectionVersion === currentSelection) select(work.id)
    } catch (reason) {
      if (scope === generation && selectionVersion === currentSelection) error.value = workError(reason)
    } finally {
      if (scope === generation) submitting.value = false
    }
  }

  async function clear(projectId: string) {
    if (submitting.value) return
    const scope = generation
    ++revision
    submitting.value = true
    error.value = undefined
    try {
      await api.clearWork(account.value, projectId)
      if (scope !== generation) return
      ++revision
      works.value = works.value.filter(item => item.projectId !== projectId)
      if (selectedId.value && !works.value.some(item => item.id === selectedId.value)) selectFromSidebar('')
    } catch (reason) {
      if (scope === generation) error.value = workError(reason)
    } finally {
      if (scope === generation) submitting.value = false
    }
  }

  watch([enabled, session, () => account.value?.origin, () => account.value?.userId], (current, previous, cleanup) => {
    const [visible, sessionId, origin, userId] = current
    if (sessionId !== previous[1] || origin !== previous[2] || userId !== previous[3]) {
      ++generation
      works.value = []
      selectedId.value = ''
      sidebarSelection.value = undefined
      error.value = undefined
      submitting.value = false
      autoSelect = true
    }
    if (!visible) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    cleanup(() => {
      stopped = true
      clearTimeout(timer)
    })

    async function refresh() {
      const request = revision
      try {
        if (submitting.value) return
        const result = await api.listWork(account.value)
        if (stopped || request !== revision) return
        const previousWork = new Map(works.value.map(work => [work.id, work]))
        works.value = result.map(item => {
          const saved = previousWork.get(item.id)
          if (!saved?.edits.some(edit => edit.recoveryText !== undefined)) return item
          return {
            ...item,
            edits: item.edits.map(edit => ({
              ...edit,
              recoveryText: saved.edits.find(original => original.path === edit.path && original.state === edit.state)?.recoveryText,
            })),
          }
        })
        if (result.length && autoSelect) select(result[0].id)
        else if (selectedId.value && !result.some(item => item.id === selectedId.value)) selectedId.value = ''
      } catch (reason) {
        if (!stopped && request === revision) error.value = workError(reason)
      } finally {
        if (!stopped) {
          timer = setTimeout(() => { void refresh() }, works.value.some(item => activeWork(item.status)) ? 750 : 3000)
        }
      }
    }
    void refresh()
  }, { immediate: true, flush: 'sync' })

  onScopeDispose(() => { ++generation })

  return { works, selectedId, sidebarSelection, submitting, error, select, selectFromSidebar, update, clear }
}

export type ProjectWorkState = ReturnType<typeof createProjectWork>
