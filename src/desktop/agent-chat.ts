import { Channel, invoke } from '@tauri-apps/api/core'

import type { AgentChat, AgentUpdate } from '../contracts/agent-chat'

export const desktopAgentChat: AgentChat = {
  manage: (editId, revision, chatId, head, version, change) => invoke('manage_agent_chat', {
    editId, revision, chatId, head, version, change,
  }),
  list: (editId, revision) => invoke('list_agent_chats', { editId, revision }),
  read: (editId, revision, chatId) => invoke('read_agent_chat', { editId, revision, chatId }),
  send: (request, onUpdate) => invoke('send_agent_message', { request, updates: new Channel<AgentUpdate>(onUpdate) }),
  stop: requestId => invoke('stop_agent_turn', { requestId }),
  close: (chatId, requestId) => invoke('close_agent_chat', { chatId, requestId }),
}
