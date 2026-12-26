import type { AgentAccount } from './agent-provider'

export interface MemoryEntry {
    revision: string
    text: string
    enabled: boolean
    projectId: string | null
    directory: string | null
    source: string | null
    sourceMissing: boolean
}

export interface MemoryGrant {
    providerId: string
    baseUrl: string
    version: number
    revisions: string[]
}

export type MemoryAction =
    | { type: 'list' }
    | { type: 'add'; text: string; projectId?: string; source?: string }
    | { type: 'edit'; revision: string; text: string; enabled: boolean }
    | { type: 'delete'; revision: string }

export type AgentMemory = (account: AgentAccount | null, action: MemoryAction) => Promise<MemoryEntry[]>
