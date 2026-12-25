export interface AgentEngineInfo {
    version: string
    path: string
}

export interface AgentEngine {
    checkOpenCode(): Promise<AgentEngineInfo>
    installOpenCode(): Promise<AgentEngineInfo>
}
