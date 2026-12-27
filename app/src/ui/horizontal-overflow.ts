import { onUpdated, ref, watch, type Ref } from 'vue'

export function useHorizontalOverflow(target: Readonly<Ref<HTMLElement | null>>) {
    const scrollable = ref(false)

    function syncOverflow() {
        const element = target.value
        scrollable.value = !!element && element.scrollWidth > element.clientWidth
    }

    watch(
        target,
        (element, _previous, onCleanup) => {
            syncOverflow()
            const Observer = element?.ownerDocument.defaultView?.ResizeObserver
            if (!element || !Observer) return
            const observer = new Observer(syncOverflow)
            observer.observe(element)
            onCleanup(() => observer.disconnect())
        },
        { flush: 'post' },
    )
    onUpdated(syncOverflow)
    return scrollable
}
