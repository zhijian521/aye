import { invoke } from '@tauri-apps/api/core'
import type { AgentMemory } from '../contracts/agent-memory'

export const desktopAgentMemory: AgentMemory = (account, action) => invoke('agent_memory', { account, action })
