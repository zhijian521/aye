import type { ChatAttachment } from './agent-chat'

export const petShortcuts = ['note', 'todo', 'search', 'chat', 'reminder', 'settings'] as const
export type PetShortcut = (typeof petShortcuts)[number]
export type PetMenuLabels = { title: string; locale: string; actions: string[]; captions: string[] }
export type PetMenuView = { labels: PetMenuLabels; layout: { x: number; y: number; size: number } }
export type PetLabels = PetMenuLabels & { open: string; reset: string; quit: string }
export type PetDrop =
    | { kind: 'plain'; text: string }
    | { kind: 'file'; file: ChatAttachment }
    | { kind: 'error'; reason: 'unsupported' | 'limit' | 'read' }
export type PetAction = PetShortcut | PetDrop
type PetControl =
    | `Key${Uppercase<string>}`
    | `Digit${number}`
    | 'Minus'
    | 'Equal'
    | 'BracketLeft'
    | 'BracketRight'
    | 'Backslash'
    | 'Semicolon'
    | 'Quote'
    | 'Comma'
    | 'Period'
    | 'Slash'
    | 'ArrowLeft'
    | 'ArrowRight'
    | 'ArrowUp'
    | 'ArrowDown'
    | 'AltLeft'
    | 'AltRight'
    | 'ShiftLeft'
    | 'ShiftRight'
    | 'CapsLock'
    | `F${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12}`
    | 'Backspace'
    | 'Enter'
    | 'Space'
    | 'Tab'
    | 'Escape'
export type PetActivity = 'rest' | 'clear' | 'input' | 'left' | 'right' | 'both' | { control: PetControl }
export type PetGaze = [x: number, y: number, idle: boolean, dock: -1 | 0 | 1, activity: PetActivity]

/** 桌宠只接收当前气泡的文案与一次性标识，不持有任务 ID 或工作区权限。 */
export interface PetNotice {
    token: string
    kind?: 'task' | 'habit' | 'approval' | 'break'
    title: string
    time: string
    later: string
    complete?: string | null
    close: string
}
export type PetNoticeResponse = { token: string; action: 'later' | 'complete' | 'dismiss' | 'open' }
export type PetNoticeEvent = PetNoticeResponse | { token: string; action: 'pause' | 'resume' }
export type PetNoticeView = [PetNotice, { x: number; y: number; width: number; below: boolean }]
