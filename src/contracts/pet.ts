import type { ChatAttachment } from './agent-chat'

export const petShortcuts = ['note', 'todo', 'search', 'chat', 'reminder', 'settings'] as const
export type PetShortcut = typeof petShortcuts[number]
export type PetLabels = { open: string; reset: string; quit: string; actions: string[] }
export type PetDrop = { kind: 'plain'; text: string }
  | { kind: 'file'; file: ChatAttachment }
  | { kind: 'error'; reason: 'unsupported' | 'limit' | 'read' }
export type PetAction = PetShortcut | PetDrop
