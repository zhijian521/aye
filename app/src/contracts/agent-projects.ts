import type { AgentAccount, ModelSettings } from './agent-provider'

export interface AgentProject {
    id: string
    path: string
    serviceId: string | null
    pinned?: boolean
}

export interface ProjectCatalog {
    projects: AgentProject[]
    services: { id: string; name: string; enabled: boolean }[]
}

export type ProjectSnapshot =
    | {
          state: 'changes'
          branch?: string | null
          changes: { path: string; staged: boolean; working: boolean; untracked: boolean }[]
          truncated: boolean
      }
    | { state: 'unavailable'; reason: 'missing' | 'notGit' | 'boundary' | 'scanFailed' }

export type ProjectAction = { type: 'setService'; serviceId: string | null } | { type: 'forget' | 'pin' | 'unpin' }

export type ProjectAccess = 'selected' | 'read' | 'develop'
export type WorkActivity = {
    tool:
        | 'find'
        | 'read'
        | 'search'
        | 'changes'
        | 'propose'
        | 'overview'
        | 'automatic'
        | 'attached'
        | 'summary'
        | 'outdated'
        | 'write'
        | 'verify'
    references: string[]
    failure?: WorkFailure
}
export type ProjectPermission = 'ask' | 'agent' | 'full' | 'native'
export type NativeItem = {
    id: string
    kind: 'agentMessage' | 'commandExecution' | 'inspection' | 'fileChange' | 'plan'
    title: string
    output: string
    status: string
    exitCode: number | null
    durationMs: number | null
    truncated?: boolean
}
export type ProjectFile = { path: string; size: number; hint?: { root: string; kind: 'manifest' | 'entry' | 'readme' } }
export type ProjectChoice = { providerId: string; version: number; model: string; effort?: ModelSettings['effort'] }

export type ProjectCheck =
    | { type: 'none' }
    | { type: 'written' }
    | { type: 'json'; path: string }
    | { type: 'contains'; path: string; expected: string }
    | { type: 'wasm'; path: string; module: string }
export type WorkStatus =
    | 'queued'
    | 'planning'
    | 'awaitingEdit'
    | 'editing'
    | 'awaitingCheck'
    | 'checking'
    | 'completed'
    | 'denied'
    | 'cancelled'
    | 'timedOut'
    | 'interrupted'
    | 'failed'
    | 'paused'
export type WorkDecision = 'allow' | 'deny' | 'cancel' | 'reconcile'
export type WorkFailure =
    | 'invalidInput'
    | 'storage'
    | 'stale'
    | 'busy'
    | 'boundary'
    | 'fileUnavailable'
    | 'serviceUnavailable'
    | 'noCandidates'
    | 'invalidPlan'
    | 'conflict'
    | 'writeFailed'
    | 'engine'
    | 'interrupted'
    | 'budget'
    | 'nativeSession'
    | 'nativeProvider'
    | 'teamRevoked'
    | 'teamUnavailable'

export interface WorkInput {
    team?: { id: string; version: number; lease: string }
    extension?: import('./agent-extensions').ExtensionGrant
    memory?: import('./agent-memory').MemoryGrant
    projectId: string
    objective: string
    enqueue?: boolean
    access?: ProjectAccess
    permission?: ProjectPermission
    choice?: ProjectChoice
    parentId?: string
    paths: string[]
    overview?: string[]
    check: ProjectCheck
}

export interface ProjectWork extends Omit<WorkInput, 'projectId' | 'memory' | 'extension' | 'team'> {
    autoRead?: boolean
    id: string
    projectId: string
    directory: string
    service: string
    model: string
    status: WorkStatus
    activity?: WorkActivity[]
    nativeItems?: NativeItem[]
    nativeProgress?: {
        startedAt: number
        requests: number
        compacting: boolean
        compactions: number
        window: number
        inputTokens: number | null
        omitted: number
    }
    steps: string[]
    edits: {
        path: string
        before: string
        after: string
        recoveryText?: string
        state: 'pending' | 'applied' | 'original' | 'changed' | 'unavailable'
    }[]
    checkResult: {
        exitCode: number
        output:
            'passed' | 'changed' | 'textMissing' | 'invalidJson' | 'fileUnavailable' | 'testFailed' | 'invalidModule'
        detail: string | null
    } | null
    approval: string | null
    expires: number
    failure: WorkFailure | null
}

export const activeWork = (status: WorkStatus) =>
    ['queued', 'planning', 'awaitingEdit', 'editing', 'awaitingCheck', 'checking'].includes(status)

const workErrors: readonly WorkFailure[] = [
    'invalidInput',
    'storage',
    'stale',
    'busy',
    'boundary',
    'fileUnavailable',
    'serviceUnavailable',
    'noCandidates',
    'invalidPlan',
    'conflict',
    'writeFailed',
    'engine',
    'interrupted',
    'budget',
    'nativeSession',
    'nativeProvider',
    'teamRevoked',
    'teamUnavailable',
]

export function workError(reason: unknown) {
    return workErrors.find((error) => reason === error) ?? 'storage'
}

export type WorkSummary = Pick<ProjectWork, 'id' | 'projectId' | 'directory' | 'objective' | 'status'> & {
    rootId: string
}
export type WorkPage = { tail?: boolean; sessions: WorkSummary[]; thread: ProjectWork[]; more: string[] }
export type WorkQuery = {
    tail?: boolean
    selected?: string
    search?: string
    detail?: string
    project?: string
    offset?: number
}

export interface AgentProjects {
    sandbox?(account: AgentAccount | null, workId: string): Promise<void>
    list(account: AgentAccount | null): Promise<ProjectCatalog>
    choose(account: AgentAccount | null): Promise<AgentProject | null>
    read(account: AgentAccount | null, projectId: string): Promise<ProjectSnapshot>
    openFolder(account: AgentAccount | null, projectId: string): Promise<void>
    manage(account: AgentAccount | null, projectId: string, action: ProjectAction): Promise<ProjectCatalog>
    files(account: AgentAccount | null, projectId: string): Promise<ProjectFile[]>
    listWork(account: AgentAccount | null, query: WorkQuery): Promise<WorkPage>
    onWorkChange(refresh: () => void): Promise<() => void>
    clearWork(account: AgentAccount | null, projectId: string): Promise<void>
    startWork(account: AgentAccount | null, input: WorkInput): Promise<ProjectWork>
    decideWork(
        account: AgentAccount | null,
        workId: string,
        approval: string | null,
        decision: WorkDecision,
    ): Promise<ProjectWork>
}

const errors = [
    'dialog',
    'openFolder',
    'busy',
    'invalidDirectory',
    'missing',
    'stale',
    'signInRequired',
    'storage',
    'serviceUnavailable',
] as const

export function projectError(reason: unknown) {
    return errors.find((error) => error === reason) ?? 'failed'
}
