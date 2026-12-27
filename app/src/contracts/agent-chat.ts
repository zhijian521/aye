import type { ToolCall, ToolGrant, ToolReply } from './workbench-tools'
import type { ProviderDraft } from './agent-provider'

export interface ChatProfile {
    baseUrl: string
    credentialId: string
    model: string
    effort?: ProviderDraft['effort']
}

export interface AgentMessage {
    extension?: import('./agent-extensions').ExtensionGrant
    memory?: import('./agent-memory').MemoryGrant
    editId: string
    providerId: string
    revision: number
    choice: Omit<ChatProfile, 'baseUrl'> & { version: number }
    chatId: string
    requestId: string
    continuing: boolean
    assistant: boolean
    workbench?: ToolGrant
    attachments?: ChatAttachment[]
    text: string
}

export interface ChatAttachment {
    name: string
    kind: 'text' | 'image'
    data: string
}

export type ChatChange =
    { action: 'edit'; title: string; group: string } | { action: 'archive' | 'restore' | 'delete' | 'pin' | 'unpin' }

export interface AgentUpdate {
    tool?: ToolCall
    sequence: number
    index: number
    text: string
    replace: boolean
}

export interface ChatUsage {
    inputTokens: number
    cachedInputTokens: number
    outputTokens: number
    reasoningOutputTokens: number
    totalTokens: number
}

export interface AgentChat {
    replyTool?: ToolReply
    manage(
        editId: string,
        revision: number,
        chatId: string,
        head: string | null,
        version: number,
        change: ChatChange,
    ): Promise<void>
    list(editId: string, revision: number): Promise<ChatSummary[]>
    read(editId: string, revision: number, chatId: string): Promise<ChatTurn[]>
    send(
        request: AgentMessage,
        onUpdate: (update: AgentUpdate) => void,
    ): Promise<string | { answer: string; usage: ChatUsage | null }>
    stop(requestId: string): Promise<void>
    close(chatId: string, requestId?: string): Promise<void>
}

export interface ChatSummary {
    assistant?: boolean
    group: string
    archived: boolean
    pinned?: boolean
    version: number
    hasAttachments: boolean
    hasImages: boolean
    providerId: string
    head: string | null
    profile: ChatProfile | null
    id: string
    title: string
    updated: number
    revision: number
}

export interface ChatTurn {
    id: string
    elapsedMs?: number
    question: string
    answer: string
    route?: { baseUrl: string; model: string; usage?: ChatUsage | null }
    images?: number
    error?: ChatError
}

const errors = [
    'busy',
    'stale',
    'tooLong',
    'engine',
    'isolation',
    'protocol',
    'disconnected',
    'stopped',
    'timeout',
    'authentication',
    'rateLimited',
    'noText',
    'historyMissing',
    'historyFailed',
    'unfinished',
    'invalidAttachment',
    'imageUnavailable',
    'cleanupFailed',
    'revoked',
    'incompatible',
    'modelUnavailable',
    'serviceError',
] as const
export type ChatError = (typeof errors)[number]

export function chatError(error: unknown): ChatError {
    return errors.find((code) => code === error) ?? 'disconnected'
}
