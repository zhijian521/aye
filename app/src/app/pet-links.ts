import { computed, ref, watch, type Ref } from 'vue'
import { activeWork, awaitingWorkApproval, type WorkSummary } from '../features/agent/project-work'
import type { Review } from '../features/agent/workbench'
import type { ReminderItem } from '../features/reminders/reminders'
import { petReactionChannel, type PetReaction } from '../features/settings/pet-behavior'

type Source = Readonly<Ref<{ id: string } | undefined>>
type Work = Pick<WorkSummary, 'id' | 'projectId' | 'status'>
interface Conversation {
    state: {
        replies: number
        running: ReadonlyMap<string, { requestId: string; stopping: boolean; revoked: boolean }>
    }
    workbench?: { cards: ReadonlyMap<string, readonly Pick<Review, 'decide'>[]> }
}
interface Links {
    active: Readonly<Ref<boolean>>
    scope: Readonly<Ref<string>>
    completed?: Source
    recorded: Source
    chat: Conversation
    assistant: Conversation
    projects: { sessions: Readonly<Ref<readonly Work[]>>; selectedId: Readonly<Ref<string>> }
    team: { tasks: Readonly<Ref<readonly Work[]>> }
    remindersOn: Readonly<Ref<boolean>>
    openItem: (item: ReminderItem) => void
    openChat: (id: string) => void
    openProject: (id: string, project: string) => void
}

export function usePetLinks(options: Links) {
    const { active, chat, assistant, projects, team, scope, remindersOn } = options
    const rest = computed(() => active.value && remindersOn.value)
    const breakDue = ref(0)
    // Keep task identifiers and navigation closures inside the main window.
    const tasks = computed(() => {
        const teamIds = new Set(team.tasks.value.map((task) => task.id))
        return [...team.tasks.value, ...projects.sessions.value.filter((row) => !teamIds.has(row.id))]
    })
    const approval = computed(() => {
        if (!active.value) return
        for (const [id, run] of assistant.state.running) {
            const decide = assistant.workbench?.cards.get(run.requestId)?.find((card) => card.decide)?.decide
            if (decide && !run.stopping && !run.revoked) return { key: decide, open: () => options.openChat(id) }
        }
        const waiting = tasks.value.filter((row) => awaitingWorkApproval(row.status))
        const task = waiting.find((row) => row.id === projects.selectedId.value) ?? waiting[0]
        if (task) return { key: task.id + ':' + task.status, open: () => options.openProject(task.id, task.projectId) }
    })
    const mode = computed(() =>
        approval.value
            ? 'waiting'
            : chat.state.running.size ||
                assistant.state.running.size ||
                tasks.value.some((task) => activeWork(task.status))
              ? 'working'
              : 'idle',
    )

    watch(
        [active, scope],
        ([enabled], _, cleanup) => {
            if (!enabled) return
            const channel = petReactionChannel()
            if (!channel) return
            const send = (reaction?: PetReaction) =>
                channel.postMessage({ mode: mode.value, rest: rest.value, reaction })
            const stops = [
                watch([mode, rest], () => send(), { immediate: true }),
                watch(options.recorded, () => send('heart')),
                watch([() => chat.state.replies, () => assistant.state.replies], () => send('wave')),
                watch(tasks, (next, before) => {
                    const running = new Set(before.filter((row) => activeWork(row.status)).map((row) => row.id))
                    if (
                        next.some(
                            (row) => (row.status === 'completed' || row.status === 'planReady') && running.has(row.id),
                        )
                    )
                        send('wave')
                }),
            ]
            if (options.completed) stops.push(watch(options.completed, () => send('smile')))
            channel.onmessage = ({ data }) => {
                if (data === 'ready') send()
                if (data === 'break' && rest.value && mode.value === 'idle') breakDue.value++
            }
            cleanup(() => {
                stops.forEach((stop) => stop())
                channel.postMessage(null)
                channel.close()
            })
        },
        { immediate: true },
    )
    return {
        active,
        rest,
        scope,
        approval,
        breakDue,
        openItem: options.openItem,
        completed: options.completed,
        recorded: options.recorded,
    }
}
export type PetLinks = ReturnType<typeof usePetLinks>
