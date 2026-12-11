import { expect, test } from '@playwright/test'

test('unmocked account requests never reach the development service', async ({ request }) => {
  const response = await request.get('/api/v1/health?example=private-value')
  expect(response.status()).toBe(503)
  expect(await response.json()).toEqual({
    code: 'e2e_unmocked_request', error: '未模拟的测试请求：GET /api/v1/health',
  })
})
