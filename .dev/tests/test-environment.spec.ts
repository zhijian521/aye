import { expect, test } from '@playwright/test'
import { minimumViewport, standardViewport } from './fixtures/desktop-viewport'

test('browser checks start at the desktop default and share its minimum', async ({ page }) => {
    expect(minimumViewport).toEqual({ width: 1000, height: 640 })
    expect(page.viewportSize()).toEqual(standardViewport)
    expect(standardViewport).toEqual({ width: 1280, height: 900 })
})

test('unmocked account requests never reach the development service', async ({ request }) => {
    const response = await request.get('/api/v1/health?example=private-value')
    expect(response.status()).toBe(503)
    expect(await response.json()).toEqual({
        code: 'e2e_unmocked_request',
        error: '未模拟的测试请求：GET /api/v1/health',
    })
})
