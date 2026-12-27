import { Channel, invoke } from '@tauri-apps/api/core'

import type { AgentChat, AgentUpdate, ChatSummary } from '../contracts/agent-chat'
import type { AgentAccount } from '../contracts/agent-provider'

export function previewAgentChats(account: AgentAccount | null): Promise<ChatSummary[]> {
    return invoke('preview_agent_chats', { account })
}

export const desktopAgentChat: AgentChat = {
    replyTool: (requestId, callId, reply) => invoke('reply_agent_tool', { requestId, callId, ...reply }),
    manage: (editId, revision, chatId, head, version, change) =>
        invoke('manage_agent_chat', {
            editId,
            revision,
            chatId,
            head,
            version,
            change,
        }),
    list: (editId, revision) => invoke('list_agent_chats', { editId, revision }),
    read: (editId, revision, chatId) => invoke('read_agent_chat', { editId, revision, chatId }),
    send: (request, onUpdate) => invoke('send_agent_message', { request, updates: new Channel<AgentUpdate>(onUpdate) }),
    stop: (requestId) => invoke('stop_agent_turn', { requestId }),
    close: (chatId, requestId) => invoke('close_agent_chat', { chatId, requestId }),
}
