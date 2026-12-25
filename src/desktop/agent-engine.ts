import { invoke } from '@tauri-apps/api/core'

import type { AgentEngine, AgentEngineInfo } from '../contracts/agent-engine'

export const desktopAgentEngine: AgentEngine = {
    checkOpenCode: () => invoke<AgentEngineInfo>('check_opencode'),
    installOpenCode: () => invoke<AgentEngineInfo>('install_opencode'),
}
