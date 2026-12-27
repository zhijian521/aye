import { onMounted, onUnmounted } from 'vue'

type StoredCredential = { protectedToken: number[] } | { browserSession: string }
export type Credential = StoredCredential | { token: string }
export const sessionKey = 'aye.account.session'

export function storedCredential(value: unknown, native: boolean, origin: string): StoredCredential | undefined {
    if (!value || typeof value !== 'object') return
    if (native && 'protectedToken' in value) {
        const bytes = value.protectedToken
        if (
            Array.isArray(bytes) &&
            bytes.length > 0 &&
            bytes.length <= 4096 &&
            bytes.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
        )
            return { protectedToken: bytes }
    }
    if (
        !native &&
        origin === window.location.origin &&
        'browserSession' in value &&
        typeof value.browserSession === 'string' &&
        /^[a-f0-9]{64}$/.test(value.browserSession)
    ) {
        return { browserSession: value.browserSession }
    }
}

export function readSession(origin: string, native: boolean) {
    try {
        const raw = localStorage.getItem(sessionKey)
        if (!raw) return
        const saved = JSON.parse(raw)
        if (saved?.origin === origin) return storedCredential(saved, native, origin)
    } catch {
        /* 存储不可用时由用户手动登录。 */
    }
}

export function saveSession(origin: string, credential: StoredCredential) {
    try {
        localStorage.setItem(sessionKey, JSON.stringify({ origin, ...credential }))
    } catch {
        /* 当前窗口仍可继续使用会话。 */
    }
}

export function forgetSession(origin: string, credential: Credential) {
    try {
        // 旧窗口的迟到 401 只能清理自己的会话。
        if (localStorage.getItem(sessionKey) === JSON.stringify({ origin, ...credential }))
            localStorage.removeItem(sessionKey)
    } catch {
        /* 存储不可用时仍清理窗口内会话。 */
    }
}

export function watchSessionActivity(check: (active: boolean) => void, storage: (event: StorageEvent) => void) {
    const inputs = ['pointerdown', 'keydown', 'wheel']
    function activity(event: Event) {
        if (event.isTrusted && document.visibilityState === 'visible') check(true)
    }
    function restore() {
        if (document.visibilityState === 'visible') check(false)
    }
    let retry: ReturnType<typeof setInterval>
    onMounted(() => {
        window.addEventListener('storage', storage)
        window.addEventListener('online', restore)
        document.addEventListener('visibilitychange', restore)
        for (const input of inputs) window.addEventListener(input, activity, { capture: true, passive: true })
        retry = setInterval(restore, 30_000)
        restore()
    })
    onUnmounted(() => {
        clearInterval(retry)
        window.removeEventListener('storage', storage)
        window.removeEventListener('online', restore)
        document.removeEventListener('visibilitychange', restore)
        for (const input of inputs) window.removeEventListener(input, activity, true)
    })
}
