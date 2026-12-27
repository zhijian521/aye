export interface Outgoing {
    operation: string
    revision: number
    body: { command: Record<string, unknown>; base: unknown }
}
export interface ExchangeCursor {
    since: number
    through?: number
    after?: string
    recent?: boolean
    phase?: 'active' | 'history'
}
export interface Exchange {
    send: (
        item: Outgoing,
    ) => Promise<{ status: 'saved' | 'conflict'; operation: string; current?: unknown; archiveId?: string }>
    pull: (cursor: ExchangeCursor) => Promise<{
        status: 'ready' | 'reset'
        through: number
        next: string | null
        entries: unknown[]
    }>
}
