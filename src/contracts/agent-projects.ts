import type { AgentAccount } from './agent-provider'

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
  | { state: 'changes'; changes: { path: string; staged: boolean; working: boolean; untracked: boolean }[]; truncated: boolean }
  | { state: 'unavailable'; reason: 'missing' | 'notGit' | 'boundary' | 'scanFailed' }

export type ProjectAction = { type: 'setService'; serviceId: string | null } | { type: 'forget' | 'pin' | 'unpin' }

export type ProjectCheck = { type: 'none' } | { type: 'json'; path: string } | { type: 'contains'; path: string; expected: string }
  | { type: 'wasm'; path: string; module: string }
export type WorkStatus = 'planning' | 'awaitingEdit' | 'editing' | 'awaitingCheck' | 'checking'
  | 'completed' | 'denied' | 'cancelled' | 'timedOut' | 'interrupted' | 'failed'
export type WorkDecision = 'allow' | 'deny' | 'cancel' | 'reconcile'
export type WorkFailure = 'invalidInput' | 'storage' | 'stale' | 'busy' | 'boundary' | 'fileUnavailable'
  | 'serviceUnavailable' | 'invalidPlan' | 'conflict' | 'writeFailed' | 'engine' | 'interrupted'

export interface WorkInput {
  projectId: string
  objective: string
  paths: string[]
  check: ProjectCheck
}

export interface ProjectWork extends Omit<WorkInput, 'projectId'> {
  id: string
  projectId: string
  directory: string
  service: string
  model: string
  status: WorkStatus
  steps: string[]
  edits: { path: string; before: string; after: string; recoveryText?: string; state: 'pending' | 'applied' | 'original' | 'changed' | 'unavailable' }[]
  checkResult: {
    exitCode: number
    output: 'passed' | 'textMissing' | 'invalidJson' | 'fileUnavailable' | 'testFailed' | 'invalidModule'
    detail: string | null
  } | null
  approval: string | null
  expires: number
  failure: WorkFailure | null
}

export const activeWork = (status: WorkStatus) => ['planning', 'awaitingEdit', 'editing', 'awaitingCheck', 'checking'].includes(status)

const workErrors: readonly WorkFailure[] = [
  'invalidInput', 'storage', 'stale', 'busy', 'boundary', 'fileUnavailable', 'serviceUnavailable',
  'invalidPlan', 'conflict', 'writeFailed', 'engine', 'interrupted',
]

export function workError(reason: unknown) {
  return workErrors.find(error => reason === error) ?? 'storage'
}

export interface AgentProjects {
  list(account: AgentAccount | null): Promise<ProjectCatalog>
  choose(account: AgentAccount | null): Promise<AgentProject | null>
  read(account: AgentAccount | null, projectId: string): Promise<ProjectSnapshot>
  openFolder(account: AgentAccount | null, projectId: string): Promise<void>
  manage(account: AgentAccount | null, projectId: string, action: ProjectAction): Promise<ProjectCatalog>
  listWork(account: AgentAccount | null): Promise<ProjectWork[]>
  clearWork(account: AgentAccount | null, projectId: string): Promise<void>
  startWork(account: AgentAccount | null, input: WorkInput): Promise<ProjectWork>
  decideWork(account: AgentAccount | null, workId: string, approval: string | null, decision: WorkDecision): Promise<ProjectWork>
}

const errors = ['dialog', 'openFolder', 'busy', 'invalidDirectory', 'missing', 'stale', 'signInRequired', 'storage', 'serviceUnavailable'] as const

export function projectError(reason: unknown) {
  return errors.find(error => error === reason) ?? 'failed'
}
