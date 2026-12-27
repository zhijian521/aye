import { invoke } from '@tauri-apps/api/core'
import type { AgentExtensions, AgentClient } from '../contracts/agent-extensions'

export const desktopAgentExtensions: AgentExtensions = (account, action) =>
    invoke('agent_extensions', { account, action })

export const desktopAgentClient: AgentClient = (account, action) => invoke('agent_client', { account, action })
