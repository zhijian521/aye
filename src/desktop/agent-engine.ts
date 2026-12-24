import { invoke } from '@tauri-apps/api/core'

import type { AgentEngine, AgentEngineInfo } from '../contracts/agent-engine'

export const desktopAgentEngine: AgentEngine = {
    checkOpenCode: () => invoke<AgentEngineInfo>('check_opencode'),
    installOpenCode: () => invoke<AgentEngineInfo>('install_opencode'),
    choose: () => invoke<boolean>('choose_agent_engine'),
    check: (reset) => invoke<AgentEngineInfo>('check_agent_engine', { reset }),
}
