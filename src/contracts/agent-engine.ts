export interface AgentEngineInfo {
  version: string
  path: string
  manual: boolean
}

export interface AgentEngine {
  choose(): Promise<boolean>
  check(reset: boolean): Promise<AgentEngineInfo>
}

const errors = ['missing', 'invalidFile', 'untrusted', 'incompatible', 'launchFailed', 'timeout', 'protocol', 'dialog', 'unsupported'] as const
export type AgentEngineError = typeof errors[number]

export function agentEngineError(error: unknown): AgentEngineError {
  return errors.find(code => code === error) ?? 'launchFailed'
}
