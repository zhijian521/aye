import type { ObjectDirective } from 'vue'

const opposite = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const
type Placement = keyof typeof opposite
type TooltipBinding = { text?: string; placement: Placement }

const activeTooltips = new WeakMap<Document, () => void>()
const bindings = new WeakMap<HTMLElement, { update: (binding: TooltipBinding) => void; dispose: () => void }>()
const hoverDelay = 340
const leaveDelay = 160
const viewportInset = 8
const gap = 8
let nextId = 0

function position(anchor: HTMLElement, popup: HTMLElement, preferred: Placement) {
    const { clientWidth, clientHeight } = anchor.ownerDocument.documentElement
    const anchorBox = anchor.getBoundingClientRect()
    const box = popup.getBoundingClientRect()
    const centerX = anchorBox.left + (anchorBox.width - box.width) / 2
    const centerY = anchorBox.top + (anchorBox.height - box.height) / 2
    const spaces = {
        top: anchorBox.top - box.height,
        bottom: clientHeight - anchorBox.bottom - box.height,
        left: anchorBox.left - box.width,
        right: clientWidth - anchorBox.right - box.width,
    }
    const placements: Placement[] = [preferred, opposite[preferred], 'bottom', 'top', 'right', 'left']
    const placement = placements.find((side) => spaces[side] >= gap + viewportInset) ?? preferred
    const points = {
        top: [centerX, anchorBox.top - box.height - gap],
        bottom: [centerX, anchorBox.bottom + gap],
        left: [anchorBox.left - box.width - gap, centerY],
        right: [anchorBox.right + gap, centerY],
    }
    const [left, top] = points[placement]
    popup.dataset.placement = placement
    popup.style.left = `${Math.max(viewportInset, Math.min(left, clientWidth - box.width - viewportInset))}px`
    popup.style.top = `${Math.max(viewportInset, Math.min(top, clientHeight - box.height - viewportInset))}px`
}

function bindTooltip(anchor: HTMLElement, binding: TooltipBinding) {
    const document = anchor.ownerDocument
    const view = document?.defaultView
    if (!view) return
    const listeners = new AbortController()
    let popup: HTMLElement | undefined
    let openListeners: AbortController | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let keyboardFocus = false
    let hovered = false

    function describe(id: string, add: boolean) {
        const ids = (anchor.getAttribute('aria-describedby') ?? '')
            .split(/\s+/)
            .filter((token) => token && token !== id)
        if (add) ids.push(id)
        if (ids.length) anchor.setAttribute('aria-describedby', ids.join(' '))
        else anchor.removeAttribute('aria-describedby')
    }

    function close() {
        clearTimeout(timer)
        if (!popup) return
        if (popup.id) describe(popup.id, false)
        popup.remove()
        popup = undefined
        openListeners?.abort()
        if (activeTooltips.get(document) === close) activeTooltips.delete(document)
    }

    function leave() {
        clearTimeout(timer)
        if (!keyboardFocus && !hovered) timer = setTimeout(close, leaveDelay)
    }

    function show() {
        const text = binding.text?.trim()
        if (popup || !text || !anchor.getClientRects().length || anchor.closest('[inert]')) return
        activeTooltips.get(document)?.()
        const surface = document.createElement('div')
        if (!surface.showPopover) return
        surface.className = 'zj-tooltip'
        surface.setAttribute('popover', 'manual')
        surface.setAttribute('role', 'tooltip')
        const visualOnly = !!anchor.closest('[aria-hidden="true"]')
        if (visualOnly) surface.setAttribute('aria-hidden', 'true')
        const content = document.createElement('span')
        content.textContent = text
        surface.append(content)
        const host = anchor.closest('dialog:modal') ?? anchor.closest('.zhijian-ui') ?? document.body
        host.append(surface)
        surface.showPopover()
        position(anchor, surface, binding.placement)
        // 标签和提示相同时，不让读屏重复播报。
        if (!visualOnly && text !== (anchor.getAttribute('aria-label') ?? anchor.textContent?.trim())) {
            surface.id = `zj-tooltip-${++nextId}`
            describe(surface.id, true)
        }
        popup = surface
        activeTooltips.set(document, close)
        openListeners = new AbortController()
        const options = { signal: openListeners.signal }
        surface.addEventListener('pointerenter', () => clearTimeout(timer), options)
        surface.addEventListener('pointerleave', leave, options)
        document.addEventListener(
            'keydown',
            (event) => {
                if (event.key !== 'Escape' || event.defaultPrevented) return
                event.preventDefault()
                close()
            },
            { ...options, capture: true },
        )
        document.addEventListener('pointerdown', close, { ...options, capture: true })
        view?.addEventListener('resize', close, options)
        view?.addEventListener(
            'scroll',
            (event) => {
                if (event.target !== content) close()
            },
            { ...options, capture: true },
        )
    }

    const options = { signal: listeners.signal }
    anchor.addEventListener(
        'pointerenter',
        (event) => {
            if (event.pointerType !== 'mouse' || !binding.text) return
            hovered = true
            clearTimeout(timer)
            if (!popup) timer = setTimeout(show, hoverDelay)
        },
        options,
    )
    anchor.addEventListener(
        'pointerleave',
        () => {
            hovered = false
            leave()
        },
        options,
    )
    anchor.addEventListener(
        'focus',
        () => {
            keyboardFocus = anchor.matches(':focus-visible')
            if (keyboardFocus) show()
        },
        options,
    )
    anchor.addEventListener(
        'blur',
        () => {
            keyboardFocus = false
            if (!hovered) close()
        },
        options,
    )
    anchor.addEventListener('click', close, options)
    anchor.addEventListener('pointerdown', close, options)
    bindings.set(anchor, {
        update(next) {
            if (binding.text === next.text && binding.placement === next.placement) return
            close()
            binding = next
        },
        dispose() {
            close()
            listeners.abort()
        },
    })
}

export const vTooltip: ObjectDirective<HTMLElement, string | undefined, never, Placement> = {
    mounted(el, { value, arg }) {
        bindTooltip(el, { text: value, placement: arg ?? 'top' })
    },
    updated(el, { value, arg }) {
        bindings.get(el)?.update({ text: value, placement: arg ?? 'top' })
    },
    beforeUnmount(el) {
        bindings.get(el)?.dispose()
        bindings.delete(el)
    },
}
