import type { AgentAccount } from './agent-provider'

export interface Skill {
    kind: 'skill'
    name: string
    instructions: string
}
export interface McpTool {
    kind: 'mcp'
    url: string
    tool: { name: string; description: string; inputSchema: Record<string, unknown> }
}
export type Extension = Skill | McpTool
export type ExtensionEntry = Extension & { revision: string; enabled: boolean }
export interface ExtensionGrant {
    kind: Extension['kind']
    revision: string
    additional?: string[]
    providerId: string
    baseUrl: string
    version: number
}
export type ExtensionAction =
    | { type: 'list' }
    | { type: 'discover'; url: string }
    | { type: 'save'; revision?: string; item: Extension }
    | { type: 'toggle'; revision: string; enabled: boolean }
    | { type: 'remove'; revision: string }
export type AgentExtensions = (account: AgentAccount | null, action: ExtensionAction) => Promise<ExtensionEntry[]>

export type ClientAction =
    | { type: 'inspect' | 'start' }
    | { type: 'stop'; id: string }
    | { type: 'approve'; id: string; code: string; pending: number; completed: number }
export interface ClientView {
    id: string
    host: string
    code?: string
    approved: boolean
    audit: [number, string][]
}
export type AgentClient = (account: AgentAccount | null, action: ClientAction) => Promise<ClientView>
