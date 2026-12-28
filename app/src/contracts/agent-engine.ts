export interface AgentEngineInfo {
    version: string
    path: string
}

export const OPEN_CODE_VERSION = '2.6.7'

export type EngineOperation = { type: 'status' | 'cancel' | 'import' }
export interface EngineInventory {
    version: string
    ready?: AgentEngineInfo
    busy: boolean
    received: number
    total: number
}
export interface AgentEngine {
    manage?(action: EngineOperation): Promise<EngineInventory>
    checkOpenCode(): Promise<AgentEngineInfo>
    installOpenCode(): Promise<AgentEngineInfo>
}
