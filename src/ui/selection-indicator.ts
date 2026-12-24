import { onUpdated, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

export function useSelectionIndicator(
    track: Readonly<Ref<HTMLElement | null>>,
    targets: string,
    selected: string,
    animateOnSelectionChange?: Readonly<Ref<string>>,
) {
    const indicator = shallowRef<{ width: string; height: string; transform: string; transitionProperty?: string }>()
    let observer: ResizeObserver | undefined
    let observed = new Set<Element>()
    let previousSelection: string | undefined

    function sync() {
        const container = track.value
        if (!container?.ownerDocument) return
        const children = new Set<Element>([container, ...container.querySelectorAll(targets)])
        for (const child of observed) if (!children.has(child)) observer?.unobserve(child)
        for (const child of children) if (!observed.has(child)) observer?.observe(child)
        observed = children

        const target = container.querySelector<HTMLElement>(selected)
        if (!target || !target.offsetWidth || !target.offsetHeight) {
            indicator.value = undefined
            return
        }

        const origin = container.getBoundingClientRect()
        const bounds = target.getBoundingClientRect()
        const left = bounds.left - origin.left - container.clientLeft + container.scrollLeft
        const top = bounds.top - origin.top - container.clientTop + container.scrollTop
        const next = {
            width: `${bounds.width}px`,
            height: `${bounds.height}px`,
            transform: `translate(${left}px, ${top}px)`,
        }
        const selection = animateOnSelectionChange?.value
        const sameSelection = animateOnSelectionChange && previousSelection === selection
        previousSelection = selection
        const current = indicator.value
        if (current?.width !== next.width || current.height !== next.height || current.transform !== next.transform) {
            indicator.value = sameSelection ? { ...next, transitionProperty: 'none' } : next
        }
    }

    watch(
        track,
        (container, _previous, cleanup) => {
            const view = container?.ownerDocument?.defaultView
            if (!view) {
                indicator.value = undefined
                return
            }
            if (view.ResizeObserver) observer = new view.ResizeObserver(sync)
            view.addEventListener('resize', sync)
            sync()
            cleanup(() => {
                observer?.disconnect()
                observed.clear()
                view.removeEventListener('resize', sync)
            })
        },
        { flush: 'post' },
    )
    onUpdated(sync)

    return indicator
}
