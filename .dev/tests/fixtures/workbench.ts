import { expect, type Locator, type Page } from '@playwright/test'

export function rail(page: Page) {
    return page.getByRole('navigation', { name: '一级导航', exact: true })
}

export async function openRailFlyout(entry: Locator) {
    // The viewport can resize before the rail takes over keyboard navigation.
    await expect(entry).toHaveAttribute('aria-keyshortcuts', /\bArrowRight\b/)
    await entry.press('ArrowRight')
    await expect(entry).toHaveAttribute('aria-expanded', 'true')
}

export function useDesktopShell(page: Page) {
    return page.addInitScript(() => {
        Object.assign(window, {
            isTauri: true,
            __TAURI_INTERNALS__: {
                metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
                transformCallback: () => 1,
                invoke: async (command: string) => (command === 'plugin:event|listen' ? 1 : false),
            },
        })
    })
}
