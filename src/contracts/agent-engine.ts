export interface AgentEngineInfo {
    version: string
    path: string
}

export type EngineOperation =
    { type: 'status' | 'cancel' | 'import' | 'download' } | { type: 'activate' | 'remove'; version: string }
export interface EngineInventory {
    versions: string[]
    installed: string[]
    busy: boolean
    received: number
    total: number
}
export interface AgentEngine {
    manage?(action: EngineOperation): Promise<EngineInventory>
    checkOpenCode(): Promise<AgentEngineInfo>
    installOpenCode(): Promise<AgentEngineInfo>
}
