import { computed, ref, watch, type InjectionKey, type Ref } from 'vue'
import type { Space } from '../../shared/workspace'

export type Session = { space: Space; session: number; owner: string }
type Point = { seq: number; at: number }
export type Timeline = {
    latest: number
    points: Point[]
    devices: (Point & { device: string })[]
    device: string
    local: { id: number; at: number }[]
}
export type Choice = 'local' | 'cloud' | 'restore' | 'replaceLocal' | 'replaceCloud'
export type Difference = {
    kind: string
    id: string
    local: Record<string, unknown> | null
    target: Record<string, unknown> | null
    conflict: boolean
}
export type Preview = {
    latest: number
    token: string
    blocked: boolean
    rows: Difference[]
    total: number
    conflicts: number
    restore: boolean
}
export type Action = {
    since?: number
    status?: 'done' | 'reset'
    updated?: string[]
    order?: string[]
    send?: Record<string, unknown>
    pull?: Record<string, unknown>
    token?: string
    preview?: Preview
    device?: string
    local?: Timeline['local']
}
type Channel = {
    current: Readonly<Ref<Session | undefined>>
    local: (space: Space, reply: unknown) => Promise<Action>
    exchange: (session: number, body: Record<string, unknown>) => Promise<unknown>
    timeline: (session: number) => Promise<unknown>
    sync: () => Promise<void>
    publish: (auth: Session, action: Action) => void
    conflict: Ref<boolean>
    error: Ref<string>
}

export function createReview(channel: Channel) {
    const open = ref(false)
    const available = computed(() => !!channel.current.value)
    watch(
        channel.current,
        () => {
            open.value = false
        },
        { flush: 'sync' },
    )
    function connection() {
        const selected = channel.current.value
        if (!selected) throw 'data-changed'
        const auth = selected
        const guard = () => {
            if (auth !== channel.current.value) throw 'data-changed'
        }
        async function step(request: Record<string, unknown>) {
            guard()
            const action = await channel.local(auth.space, { status: 'review', request })
            guard()
            return action
        }
        async function head() {
            const result = (await channel.timeline(auth.session)) as Pick<Timeline, 'latest' | 'points' | 'devices'>
            guard()
            if (!Number.isSafeInteger(result.latest) || !Array.isArray(result.points) || !Array.isArray(result.devices))
                throw 'invalid-backup'
            return result
        }
        async function finish(action: Action) {
            guard()
            channel.publish(auth, action)
            await channel.sync()
            guard()
            if (channel.error.value) throw 'sync-pending'
        }
        return { auth, step, guard, head, finish }
    }
    async function load(): Promise<Timeline> {
        const { head, step } = connection()
        const cloud = await head()
        const { device, local } = await step({ action: 'list' })
        if (!device || !local) throw 'invalid-backup'
        return { ...cloud, device, local }
    }
    async function preview(
        request: { latest: number; point?: number; local?: number } | { token: string; offset: number },
    ) {
        const { auth, step, guard } = connection()
        let data = await step({ action: 'token' in request ? 'page' : 'begin', ...request })
        while (data.pull) {
            const response = (await channel.exchange(auth.session, { pull: data.pull })) as {
                status: string
                through: number
                groups: unknown[]
            }
            guard()
            if (response.status !== 'ready') throw 'data-changed'
            data = await step({
                action: 'append',
                token: data.token,
                through: response.through,
                groups: response.groups,
            })
        }
        if (!data.preview) throw 'invalid-backup'
        return data.preview
    }
    async function apply(snapshot: Preview, choice: Choice) {
        const { step, head, finish } = connection()
        const { latest } = await head()
        if (latest !== snapshot.latest) throw 'data-changed'
        await finish(await step({ action: 'apply', token: snapshot.token, latest, choice }))
    }
    async function takeover(role: string, expected: string) {
        const { auth, guard, finish } = connection()
        await channel.sync()
        guard()
        if (channel.error.value) throw 'sync-pending'
        await finish(await channel.local(auth.space, { status: 'takeover', role, expected }))
    }
    return {
        open,
        available,
        load,
        preview,
        apply,
        takeover,
        sync: channel.sync,
        conflict: channel.conflict,
        error: channel.error,
    }
}
export type SyncReview = ReturnType<typeof createReview>
export const fantasyReviewKey: InjectionKey<SyncReview> = Symbol('fantasy-review')
