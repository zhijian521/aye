import { computed, ref, shallowRef, watch, type Ref } from 'vue'

import {
    activeWork,
    awaitingWorkApproval,
    stoppableTeamWork,
    workError,
    type AgentProjects,
    type TeamActivity,
} from '../../contracts/agent-projects'
import type { AgentAccount } from '../../contracts/agent-provider'
import { t } from '../../localization'
import { createMessageQueue } from '../../ui'
import type { ProjectWorkState } from './project-work'

export function createTeamActivity(
    api: AgentProjects,
    account: Readonly<Ref<AgentAccount | null>>,
    session: Readonly<Ref<number>>,
    visible: Readonly<Ref<boolean>>,
    work: ProjectWorkState,
    openTask: (id: string, projectId: string) => void,
) {
    const messages = createMessageQueue()
    const tasks = shallowRef<TeamActivity[]>([])
    const unread = computed(() => new Set(tasks.value.filter((task) => task.unread).map((task) => task.id)))
    const stopping = ref<string>()
    const error = ref<ReturnType<typeof workError>>()
    const foreground = ref(false)
    const selected = computed(() => (visible.value && foreground.value ? work.selectedId.value : ''))
    const reading = computed(() => {
        const tail = work.thread.value.at(-1)
        return tail?.id === selected.value && tail.team && !activeWork(tail.status) ? tail.id : ''
    })
    let generation = 0
    let refresh = () => {}
    const notices = new Map<number, string>()

    watch([unread, messages.items], ([pending, items]) => {
        for (const [notice, taskId] of notices) {
            if (!items.some((item) => item.id === notice)) notices.delete(notice)
            else if (!pending.has(taskId)) messages.dismiss(notice)
        }
    })

    function open(task: TeamActivity) {
        if (tasks.value.some((item) => item.id === task.id)) openTask(task.id, task.projectId)
    }

    async function stop(task: TeamActivity) {
        if (stopping.value || !stoppableTeamWork(task.status)) return
        const scope = generation
        const identity = account.value
        stopping.value = task.id
        error.value = undefined
        try {
            let approval: string | null = null
            if (awaitingWorkApproval(task.status)) {
                const page = await api.listWork(identity, { detail: task.id })
                if (scope !== generation) return
                const current = page.thread.find((item) => item.id === task.id)
                if (!current || !stoppableTeamWork(current.status)) return
                approval = current.approval
            }
            await api.decideWork(identity, task.id, approval, 'cancel')
        } catch (cause) {
            if (scope === generation) error.value = workError(cause)
        } finally {
            if (scope === generation) {
                stopping.value = undefined
                refresh()
            }
        }
    }

    watch(
        [session, () => account.value?.origin, () => account.value?.userId],
        (_, __, cleanup) => {
            const scope = ++generation
            const identity = account.value
            tasks.value = []
            messages.clear()
            stopping.value = error.value = undefined
            let stopped = false
            let readingSnapshot = false
            let requested = false
            let timer: ReturnType<typeof setTimeout> | undefined
            const current = () => !stopped && scope === generation
            function wake() {
                if (!current()) return
                clearTimeout(timer)
                requested = true
                if (!readingSnapshot) void read()
            }
            function visibility() {
                foreground.value = document.visibilityState === 'visible' && document.hasFocus()
                wake()
            }
            async function read() {
                requested = false
                readingSnapshot = true
                try {
                    const snapshot = await api.teamActivity(identity)
                    if (!current() || !Array.isArray(snapshot)) return
                    tasks.value = snapshot
                    for (const task of snapshot) {
                        if (!current()) return
                        if (!task.unread) continue
                        if (reading.value === task.id) {
                            const read = await api.acknowledgeTeamResult(identity, task.id, 'read')
                            if (read && current()) tasks.value = tasks.value.filter((item) => item.id !== task.id)
                        } else if (
                            foreground.value &&
                            selected.value !== task.id &&
                            task.notify &&
                            messages.items.value.length < 3
                        ) {
                            const claimed = await api.acknowledgeTeamResult(identity, task.id, 'notify')
                            if (!current()) return
                            if (claimed && selected.value !== task.id) {
                                const notice = messages.show(
                                    t('agent.activity.result', {
                                        title: task.objective.split(/\r?\n/, 1)[0].slice(0, 100),
                                        status: t(`agent.work.status.${task.status}`),
                                    }),
                                    {
                                        duration: 30_000,
                                        tone: task.status === 'completed' ? 'success' : 'warning',
                                        action: {
                                            label: t('agent.activity.open'),
                                            onClick: () => {
                                                if (!current()) return
                                                if (notice) messages.dismiss(notice)
                                                open(task)
                                            },
                                        },
                                    },
                                )
                                if (notice) notices.set(notice, task.id)
                            }
                        }
                    }
                } catch {
                    // Keep the previous snapshot until the next event or focus refresh.
                } finally {
                    readingSnapshot = false
                    if (current()) {
                        if (requested) void read()
                        else
                            timer = setTimeout(wake, tasks.value.some((task) => activeWork(task.status)) ? 5000 : 30000)
                    }
                }
            }
            refresh = wake
            const unlisten = api.onWorkChange(wake).catch(() => undefined)
            const stopWatching = watch([reading, () => messages.items.value.length], () => wake())
            window.addEventListener('focus', visibility)
            window.addEventListener('blur', visibility)
            document.addEventListener('visibilitychange', visibility)
            cleanup(() => {
                stopped = true
                stopWatching()
                refresh = () => {}
                clearTimeout(timer)
                void unlisten.then((stopListener) => stopListener?.())
                window.removeEventListener('focus', visibility)
                window.removeEventListener('blur', visibility)
                document.removeEventListener('visibilitychange', visibility)
            })
            visibility()
        },
        { immediate: true, flush: 'sync' },
    )

    return { tasks, unread, messages, session, stopping, error, open, stop }
}

export type TeamActivityState = ReturnType<typeof createTeamActivity>
