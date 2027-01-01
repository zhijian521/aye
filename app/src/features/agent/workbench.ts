export type { WorkbenchTools, WorkItem, Review, ToolCall } from '../../contracts/workbench-tools'
import { reactive } from 'vue'
import type { Review, ToolCall, ToolMode, ToolReply, WorkbenchTools, WorkItem } from '../../contracts/workbench-tools'

export function createWorkbench(getTools: () => WorkbenchTools | undefined, reply: ToolReply) {
    const modes = reactive(new Map<string, ToolMode>())
    const cards = reactive(new Map<string, Review[]>())
    const cardOwners = new Map<string, string>()
    let generation = 0
    const available = () => getTools()?.available() ?? false
    function cancel(id: string) {
        for (const card of cards.get(id) ?? []) {
            card.decide?.(false)
            card.retry?.(false)
            for (const item of card.items) if (item.status === 'preview') item.status = 'cancelled'
        }
    }
    function discard(id: string) {
        cards.delete(id)
        cardOwners.delete(id)
    }
    function reset({ keepReceipts = false } = {}) {
        ++generation
        modes.clear()
        for (const [id, reviews] of cards) {
            cancel(id)
            if (!keepReceipts || !reviews.some((card) => card.items.some((item) => item.status !== 'cancelled')))
                discard(id)
        }
    }
    function forget(chatId: string) {
        modes.delete(chatId)
        for (const [id, owner] of cardOwners) {
            if (owner !== chatId) continue
            cancel(id)
            discard(id)
        }
    }
    function start(chatId: string, requestId: string, active: () => boolean) {
        const scope = generation
        const valid = () => scope === generation && active()
        const mode = modes.get(chatId) ?? 'ask'
        const session = getTools()?.start(mode, valid)
        if (!session) return
        const seen = new Set<string>()
        const review = (card: Review) =>
            new Promise<boolean>((resolve) => {
                if (!valid()) {
                    resolve(false)
                    return
                }
                if (!cards.has(requestId)) {
                    cards.set(requestId, [])
                    cardOwners.set(requestId, chatId)
                }
                cards.get(requestId)!.push(card)
                if (cards.size > 80) {
                    for (const [key, reviews] of cards)
                        if (key !== requestId && !reviews.some((r) => r.decide || r.retry)) {
                            discard(key)
                            break
                        }
                }
                const timer = setTimeout(() => card.decide?.(false), 60000)
                card.decide = (approved) => {
                    if (!card.decide) return
                    clearTimeout(timer)
                    card.decide = undefined
                    resolve(approved && valid())
                }
            })
        async function handle(call: ToolCall) {
            if (!valid() || seen.has(call.id)) return
            seen.add(call.id)
            const respond = (result: unknown) => reply(requestId, call.id, { result })
            try {
                if (call.name === 'external') {
                    if (
                        !call.review ||
                        typeof call.args.preview !== 'string' ||
                        typeof call.args.name !== 'string' ||
                        typeof call.args.url !== 'string'
                    )
                        throw new Error()
                    const item = reactive<WorkItem>({
                        kind: 'external',
                        id: call.id,
                        operation: call.id,
                        title: call.args.name + ' · ' + call.args.url,
                        date: '',
                        projectId: '',
                        markdown: call.args.preview.replace(
                            /[\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]/g,
                            (c) => '\\u' + c.charCodeAt(0).toString(16),
                        ),
                        included: true,
                        status: 'preview',
                    })
                    const approved = await review(
                        reactive<Review>({
                            items: [item],
                            projects: [],
                            duplicate: () => false,
                            open: () => {},
                        }),
                    )
                    if (!approved || !valid()) {
                        item.status = 'cancelled'
                        if (valid()) await respond({ error: 'cancelled' })
                        return
                    }
                    await reply(requestId, call.id, { reviewed: true })
                    if (!valid()) {
                        item.status = 'cancelled'
                        return
                    }
                    await respond({ approved: true })
                    item.status = 'approved'
                    return
                }
                const result = await session!.call(call, review, async (reviewed) => {
                    if (!valid()) throw new Error()
                    await reply(requestId, call.id, { reviewed })
                    if (!valid()) throw new Error()
                })
                if (valid()) await respond(result)
            } catch {
                cancel(requestId)
                if (valid()) await respond({ error: 'invalidOrUnavailable' }).catch(() => {})
            }
        }
        return { grant: session.grant, handle }
    }
    return { modes, cards, available, start, cancel, reset, forget }
}
