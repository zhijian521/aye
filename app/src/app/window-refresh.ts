import { onMounted, onUnmounted } from 'vue'
import { listenMainTray } from '../desktop/pet'

// Only passive checks pause. Saves, sync retries and the alarm clock have their own lifetimes.
export function useWindowRefresh(
    desktop: boolean,
    refresh: (reason: 'timer' | 'background' | 'resume' | 'online') => void,
) {
    let inTray = false
    let visible = !document.hidden
    let timer: number | undefined
    let unlisten: Promise<(() => void) | undefined> | undefined
    let restoredAt = -Infinity

    function schedule() {
        window.clearInterval(timer)
        if (visible || desktop) timer = window.setInterval(() => refresh(visible ? 'timer' : 'background'), 30_000)
    }
    function visibility() {
        const next = !inTray && !document.hidden
        if (visible === next) return
        visible = next
        schedule()
        if (visible) {
            restoredAt = performance.now()
            refresh('resume')
        }
    }
    function focus() {
        // The same restore may produce both visibility and focus, in either order.
        if (!visible || performance.now() - restoredAt < 250) return
        schedule()
        refresh('resume')
    }
    function blur() {
        restoredAt = -Infinity
    }
    function online() {
        schedule()
        refresh('online')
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
        document.addEventListener('visibilitychange', visibility)
        schedule()
    })
    onUnmounted(() => {
        window.clearInterval(timer)
        void unlisten?.then((stop) => stop?.())
        window.removeEventListener('focus', focus)
        window.removeEventListener('blur', blur)
        window.removeEventListener('online', online)
        document.removeEventListener('visibilitychange', visibility)
    })
}
