import { expect, test } from '@playwright/test'
import { minimumViewport } from './fixtures/desktop-viewport'

test('the default browser viewport matches the minimum desktop window', async ({ page }) => {
  expect(minimumViewport).toEqual({ width: 1200, height: 900 })
  expect(page.viewportSize()).toEqual(minimumViewport)
})

test('unmocked account requests never reach the development service', async ({ request }) => {
  const response = await request.get('/api/v1/health?example=private-value')
  expect(response.status()).toBe(503)
  expect(await response.json()).toEqual({
    code: 'e2e_unmocked_request', error: '未模拟的测试请求：GET /api/v1/health',
  })
})
