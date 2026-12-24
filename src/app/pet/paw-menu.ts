import { h, render } from 'vue'
import { petWindow, type PetShortcut } from '../../desktop/pet'
import PawMenu from './PawMenu.vue'

type MenuRequest = ReturnType<typeof petWindow.menu>

/** 画布始终固定，靠近屏幕边缘时才让猫和菜单一起向内偏移。 */
export function installPawMenu(cat: HTMLButtonElement, canOpen: () => boolean) {
    const host = document.querySelector<HTMLElement>('#shortcuts')!
    let opening: MenuRequest | undefined
    let closing: Promise<void> | undefined

    function clear() {
        render(null, host)
        cat.style.translate = ''
        cat.setAttribute('aria-expanded', 'false')
        opening = undefined
        closing = undefined
    }

    function close(action?: PetShortcut) {
        if (!opening) return
        closing ??= dismiss(opening, action)
        return closing
    }

    async function dismiss(request: MenuRequest, action?: PetShortcut) {
        const view = await request
        if (request !== opening) return
        if (!view) return clear()
        const ring = host.firstElementChild
        cat.style.translate = ''
        if (ring && !document.hidden) {
            ring.classList.add('is-closing')
            // 只等猫爪和按钮归位，跳过猫头 SVG 的无限呼吸动画。
            const exit = [...ring.getAnimations({ subtree: true }), ...cat.getAnimations()]
            await Promise.allSettled(exit.map((animation) => animation.finished))
        }
        if (request !== opening) return
        try {
            await petWindow.closeMenu(action).catch((error) => {
                if (!action || request !== opening) throw error
                // 原生窗口可能已经收起，仅重试收起，避免重复执行快捷操作。
                console.error(error)
                return petWindow.closeMenu()
            })
        } catch (error) {
            console.error(error)
            if (ring && request === opening) {
                cat.style.translate = host.style.translate
                ring.classList.remove('is-closing')
                closing = undefined
                return
            }
        }
        if (request !== opening) return
        clear()
        if (!action && document.hasFocus()) cat.focus({ preventScroll: true })
    }

    async function toggle(keyboard: boolean) {
        // Chromium also fires contextmenu on release of the dedicated menu key.
        if (opening) return keyboard ? undefined : close()
        if (!canOpen() || document.hidden) return
        cat.focus({ preventScroll: true })
        const request = petWindow.menu(keyboard).catch((error) => {
            console.error(error)
            return null
        })
        opening = request
        const view = await request
        if (closing || request !== opening) return
        if (!view) return clear()
        const { labels, layout } = view
        host.style.width = host.style.height = `${layout.size}px`
        host.style.translate = `${layout.x}px ${layout.y}px`
        cat.style.translate = host.style.translate
        document.documentElement.lang = labels.locale
        cat.setAttribute('aria-expanded', 'true')
        render(h(PawMenu, { labels, keyboard, onSelect: close }), host)
    }

    document.addEventListener('contextmenu', (event) => {
        event.preventDefault()
        void toggle(event.button !== 2)
    })
    document.addEventListener('keydown', (event) => {
        if (opening && event.key === 'Escape') {
            event.preventDefault()
            void close()
        } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
            event.preventDefault()
            if (!event.repeat) void toggle(true)
        }
    })
    window.addEventListener('blur', () => void close())
    window.addEventListener('pagehide', () => {
        if (!opening) return
        clear()
        void petWindow.closeMenu().catch(console.error)
    })
    window.addEventListener('pet-reset', clear)
    return {
        close,
        get active() {
            return !!opening
        },
    }
}
