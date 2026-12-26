import { invoke } from '@tauri-apps/api/core'

import type { AgentEngine, AgentEngineInfo, EngineInventory } from '../contracts/agent-engine'

export const desktopAgentEngine: AgentEngine = {
    manage: (action) => invoke<EngineInventory>('manage_opencode', { action }),
    checkOpenCode: () => invoke<AgentEngineInfo>('check_opencode'),
    installOpenCode: () => invoke<AgentEngineInfo>('install_opencode'),
}
