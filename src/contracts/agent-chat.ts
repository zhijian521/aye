export interface AgentMessage {
  editId: string
  revision: number
  chatId: string
  requestId: string
  continuing: boolean
  text: string
}

export interface AgentUpdate {
  sequence: number
  index: number
  text: string
  replace: boolean
}

export interface AgentChat {
  list(editId: string, revision: number): Promise<ChatSummary[]>
  read(editId: string, revision: number, chatId: string): Promise<ChatTurn[]>
  send(request: AgentMessage, onUpdate: (update: AgentUpdate) => void): Promise<string>
  stop(requestId: string): Promise<void>
  close(chatId: string): Promise<void>
}

export interface ChatSummary {
  id: string
  title: string
  updated: number
  revision: number
}

export interface ChatTurn {
  id: string
  question: string
  answer: string
  error?: ChatError
}

const errors = [
  'busy', 'stale', 'tooLong', 'engine', 'isolation', 'protocol', 'disconnected', 'stopped',
  'timeout', 'authentication', 'rateLimited', 'noText', 'historyMissing', 'historyFailed', 'unfinished',
] as const
export type ChatError = typeof errors[number]

export function chatError(error: unknown): ChatError {
  return errors.find(code => code === error) ?? 'disconnected'
}
