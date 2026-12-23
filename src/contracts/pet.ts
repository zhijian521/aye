import type { ChatAttachment } from './agent-chat'

export const petShortcuts = ['note', 'todo', 'search', 'chat', 'reminder', 'settings'] as const
export type PetShortcut = typeof petShortcuts[number]
export type PetMenuLabels = { title: string; locale: string; actions: string[]; captions: string[] }
export type PetMenuView = { labels: PetMenuLabels; layout: { x: number; y: number; size: number } }
export type PetLabels = PetMenuLabels & { open: string; reset: string; quit: string }
export type PetDrop = { kind: 'plain'; text: string }
  | { kind: 'file'; file: ChatAttachment }
  | { kind: 'error'; reason: 'unsupported' | 'limit' | 'read' }
export type PetAction = PetShortcut | PetDrop
