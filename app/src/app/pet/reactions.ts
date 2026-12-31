import { petReactionChannel, type PetReaction } from '../../features/settings/pet-behavior'

const breakInterval = 50 * 60 * 1000
// Count only consecutive samples from the existing Windows activity loop.
export function createBreakClock() {
    let started: number | undefined
    let last = 0
    return (now: number, active: boolean, busy: boolean) => {
        if (!active || now - last > 5000) started = undefined
        last = now
        if (!active) return false
        started ??= now
        if (busy || now - started < breakInterval) return false
        started = now
        return true
    }
}
export function installReactions(cat: HTMLButtonElement, motion: MediaQueryList) {
    const channel = petReactionChannel()
    let rest = false
    const due = createBreakClock()
    let timeout: number | undefined
    function clear() {
        window.clearTimeout(timeout)
        delete cat.dataset.reaction
    }
    function play(reaction: PetReaction) {
        if (
            motion.matches ||
            document.hidden ||
            cat.ariaExpanded === 'true' ||
            cat.dataset.mood === 'carried' ||
            cat.hasAttribute('data-drop')
        )
            return
        clear()
        cat.dataset.reaction = reaction
        timeout = window.setTimeout(clear, reaction === 'heart' ? 1750 : 1400)
    }
    if (channel) {
        channel.onmessage = ({ data }) => {
            if (data === null) {
                clear()
                delete cat.dataset.agent
                rest = false
                due(0, false, false)
                return
            }
            if (!data || !['idle', 'working', 'waiting'].includes(data.mode)) return
            if (data.mode === 'idle') delete cat.dataset.agent
            else cat.dataset.agent = data.mode
            if (rest !== data.rest) due(0, false, false)
            rest = data.rest === true
            if (['heart', 'wave', 'smile'].includes(data.reaction)) play(data.reaction)
        }
        channel.postMessage('ready')
        window.addEventListener('pagehide', () => channel.close(), { once: true })
    }
    // Reuse the existing OS idle signal. Never count sleep, time hidden or a stalled sampling loop.
    return (idle: boolean, now: number) => {
        if (!rest) return
        const busy =
            !!cat.dataset.agent ||
            !!cat.dataset.notice ||
            cat.ariaExpanded === 'true' ||
            cat.dataset.mood !== 'awake' ||
            cat.matches(':active,[data-drop],[data-reaction]')
        if (due(now, !idle, busy)) channel?.postMessage('break')
    }
}
