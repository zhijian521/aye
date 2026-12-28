export type ToolMode = 'read' | 'ask' | 'auto'
export type ToolGrant = { lease: string; mode: ToolMode; today: string; time?: string }
export type ToolCall = { id: string; name: string; args: Record<string, unknown>; review: boolean }
export type ToolReply = (
    requestId: string,
    callId: string,
    reply: { reviewed: boolean } | { result: unknown },
) => Promise<void>
export type ToolStatus =
    | 'preview'
    | 'saving'
    | 'authorized'
    | 'approved'
    | 'cancelled'
    | 'saved'
    | 'exists'
    | 'pending'
    | 'synced'
    | 'conflict'
    | 'uncertain'
    | 'failed'
    | 'syncFailed'
    | 'syncConflict'
    | 'rejected'
type HabitStep = 'notStarted' | 'saved' | 'failed' | 'uncertain'
export type WorkItem = {
    kind:
        | 'external'
        | 'create'
        | 'complete'
        | 'reschedule'
        | 'note'
        | 'readNote'
        | 'append'
        | 'bookmark'
        | 'habit'
        | 'habitCheckIn'
        | 'alarm'
        | 'taskReminder'
    id: string
    operation: string
    title: string
    date: string
    projectId: string
    markdown?: string
    detail?: string
    remindersEnabled?: boolean
    habitWeeks?: number
    habit?: {
        note: HabitStep
        plan: HabitStep
        reminder?: HabitStep
    }
    included: boolean
    status: ToolStatus
}
export type Review = {
    items: WorkItem[]
    projects: { value: string; label: string }[]
    duplicate: (items: WorkItem[]) => boolean
    retry?: (retry: boolean) => void
    decide?: (approved: boolean) => void
    open: (item: WorkItem) => void
}
export type ToolSession = {
    grant: ToolGrant
    call: (
        tool: ToolCall,
        review: (value: Review) => Promise<boolean>,
        claim: (approved: boolean) => Promise<void>,
    ) => Promise<unknown>
}
export interface WorkbenchTools {
    available: () => boolean
    start: (mode: ToolMode, valid: () => boolean) => ToolSession | undefined
}
