import { getCurrentScope, onScopeDispose, readonly, shallowRef } from 'vue'

export type MessageTone = 'info' | 'success' | 'warning' | 'error'
export interface MessageAction {
    label: string
    onClick: (event: MouseEvent) => void
}

export interface MessageOptions {
    tone?: MessageTone
    /** Auto-dismiss delay in milliseconds. Set to 0 to keep the message until closed. */
    duration?: number
    action?: MessageAction
    secondaryAction?: MessageAction
}

interface MessageEntry {
    id: number
    text: string
    tone: MessageTone
    duration: number
    action?: MessageAction
    secondaryAction?: MessageAction
}

/** Create an independent queue for a single MessageHost. */
export function createMessageQueue() {
    const items = shallowRef<MessageEntry[]>([])
    const timers = new Map<number, ReturnType<typeof setTimeout>>()
    let lastId = 0

    function pause(id: number) {
        clearTimeout(timers.get(id))
        timers.delete(id)
    }

    function dismiss(id: number) {
        pause(id)
        items.value = items.value.filter((item) => item.id !== id)
    }

    function resume(id: number) {
        pause(id)
        const item = items.value.find((entry) => entry.id === id)
        if (item && item.duration > 0)
            timers.set(
                id,
                setTimeout(() => dismiss(id), item.duration),
            )
    }

    function clear() {
        for (const id of timers.keys()) pause(id)
        items.value = []
    }

    function show(text: string, { tone = 'info', duration = 4200, action, secondaryAction }: MessageOptions = {}) {
        if (!text.trim()) return
        const id = ++lastId
        const [oldest] = items.value
        if (items.value.length >= 3) pause(oldest.id)
        items.value = [...items.value.slice(-2), { id, text, tone, duration, action, secondaryAction }]
        resume(id)
        return id
    }

    if (getCurrentScope()) onScopeDispose(clear)

    return {
        items: readonly(items),
        show,
        dismiss,
        clear,
        pause,
        resume,
        info: (text: string) => show(text),
        success: (text: string) => show(text, { tone: 'success' }),
        warning: (text: string) => show(text, { tone: 'warning' }),
        error: (text: string) => show(text, { tone: 'error' }),
    }
}

export type MessageQueue = ReturnType<typeof createMessageQueue>
