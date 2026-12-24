import { expect, type Page } from '@playwright/test'

import { mockIdleWorkspace } from './account'

export async function prepareProjectBoard(page: Page) {
    await mockIdleWorkspace(page)
    await page.addInitScript(() => {
        if (!localStorage.getItem('aye.project-todos.view')) localStorage.setItem('aye.project-todos.view', 'projects')
    })
}

export async function signInForSync(page: Page) {
    await page.route('**/api/v1/login', (route) =>
        route.fulfill({
            json: {
                token: 'a'.repeat(43),
                user: { id: 'member', username: 'reader', nickname: '读者', role: 'member' },
            },
        }),
    )
    await page.getByRole('button', { name: '账号登录', exact: true }).and(page.locator('.profile-entry')).press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Aye App', exact: true })
    await dialog.getByLabel('用户名').fill('reader')
    await dialog.getByLabel('密码').fill('test-password')
    await dialog.getByRole('button', { name: '登录工作台' }).press('Enter')
    await expect(dialog).toBeHidden()
}
