import type { Page } from '@playwright/test'

export function galleryTrigger(page: Page) {
    return page.locator('.workspace > .shell-rail').getByRole('button', { name: 'Aye', exact: true })
}

export async function openComponentGallery(page: Page, key?: 'Enter' | 'Space') {
    const trigger = galleryTrigger(page)
    for (let count = 0; count < 5; count++) {
        if (key) await trigger.press(key)
        else await trigger.click()
    }
}
