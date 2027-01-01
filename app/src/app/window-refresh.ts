import { onMounted, onUnmounted } from 'vue'
import { listenMainTray } from '../desktop/pet'

// Only passive checks pause. Saves, sync retries and the alarm clock have their own lifetimes.
export function useWindowRefresh(
    desktop: boolean,
    refresh: (reason: 'timer' | 'background' | 'resume' | 'online', wakeAt?: number) => void,
) {
    let inTray = false
    let visible = !document.hidden
    let timer: number | undefined
    let wakeTimer: number | undefined
    let wakeAt = 0
    let reconnected = false
    let unlisten: Promise<(() => void) | undefined> | undefined
    let restoredAt = -Infinity

    function schedule() {
        window.clearInterval(timer)
        if (visible || desktop) timer = window.setInterval(() => refresh(visible ? 'timer' : 'background'), 30_000)
    }
    function wake() {
        wakeAt = performance.now()
        if (wakeTimer !== undefined) return
        // Tray, focus, visibility and network events can arrive in separate tasks on the same restore.
        window.clearInterval(timer)
        wakeTimer = window.setTimeout(() => {
            wakeTimer = undefined
            schedule()
            const online = reconnected
            reconnected = false
            if (online || visible) refresh(online ? 'online' : 'resume', wakeAt)
        }, 32)
    }
    function visibility() {
        const next = !inTray && !document.hidden
        if (visible === next) return
        visible = next
        if (visible) {
            restoredAt = performance.now()
            wake()
        } else schedule()
    }
    function pageShow(event: PageTransitionEvent) {
        if (!event.persisted) return
        visibility()
        if (visible) wake()
    }
    function focus() {
        // The same restore may produce both visibility and focus, in either order.
        if (!visible || performance.now() - restoredAt < 250) return
        wake()
    }
    function blur() {
        restoredAt = -Infinity
    }
    function online() {
        reconnected = true
        wake()
    }

    onMounted(() => {
        if (desktop)
            unlisten = listenMainTray((hidden) => {
                inTray = hidden
                visibility()
            }).catch(() => undefined)
        window.addEventListener('focus', focus)
        window.addEventListener('blur', blur)
        window.addEventListener('online', online)
        window.addEventListener('pageshow', pageShow)
        document.addEventListener('visibilitychange', visibility)
        schedule()
    })
    onUnmounted(() => {
        window.clearInterval(timer)
        window.clearTimeout(wakeTimer)
        void unlisten?.then((stop) => stop?.())
        window.removeEventListener('focus', focus)
        window.removeEventListener('blur', blur)
        window.removeEventListener('online', online)
        window.removeEventListener('pageshow', pageShow)
        document.removeEventListener('visibilitychange', visibility)
    })
}
