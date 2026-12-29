import { readonly, ref } from 'vue'

const key = 'aye.settings.windowZoom'
const defaultPercent = 100
export const zoomLevels = [80, 90, 100, 110, 120, 130, 140, 150]

export function useWindowZoom(applyZoom: (factor: number) => Promise<void>) {
    const percent = ref(defaultPercent)
    const failed = ref(false)
    const sessionOnly = ref(false)
    let applied = defaultPercent
    let applying = false

    async function apply() {
        applying = true
        while (applied !== percent.value) {
            const requested = percent.value
            try {
                await applyZoom(requested / 100)
            } catch {
                if (requested === percent.value) {
                    percent.value = applied
                    failed.value = true
                }
                continue
            }
            applied = requested
            try {
                localStorage.setItem(key, String(applied))
                sessionOnly.value = false
            } catch {
                sessionOnly.value = true
            }
        }
        applying = false
    }

    function setPercent(value: number) {
        if (!zoomLevels.includes(value) || value === percent.value) return
        failed.value = false
        percent.value = value
        if (!applying) void apply()
    }

    function step(direction: -1 | 1) {
        const next = zoomLevels[zoomLevels.indexOf(percent.value) + direction]
        if (next !== undefined) setPercent(next)
    }

    try {
        setPercent(Number(localStorage.getItem(key)))
    } catch {
        // The window starts at its default zoom when storage is unavailable.
    }

    return {
        percent: readonly(percent),
        failed: readonly(failed),
        sessionOnly: readonly(sessionOnly),
        setPercent,
        step,
        reset: () => setPercent(defaultPercent),
    }
}

export type WindowZoom = ReturnType<typeof useWindowZoom>
