import { expect, test } from '@playwright/test'

import type { EarningsEntry, PointCardMonth } from '../src/contracts/earnings'
import { buildOverview } from '../src/features/fantasy-assistant/overview/overview'

const entries: EarningsEntry[] = [
  { id: 'a', occurredOn: '2024-02-01', direction: 'income', amountCoins: 1200, note: '' },
  { id: 'b', occurredOn: '2024-02-24', direction: 'expense', amountCoins: 1500, note: '' },
  { id: 'c', occurredOn: '2024-03-01', direction: 'income', amountCoins: 1300, note: '' },
]
const cards: PointCardMonth = { roles: [{ id: 'r', name: '少侠' }], unitCoins: 50, sessions: [
  { id: 's1', roleId: 'r', occurredOn: '2024-02-01', startedAt: null, seconds: 3600, unitCoins: 50, costCoins: 300 },
  { id: 's2', roleId: 'r', occurredOn: '2024-01-01', startedAt: null, seconds: 3600, unitCoins: 50, costCoins: 300 },
  { id: 's3', roleId: 'r', occurredOn: '2024-03-01', startedAt: 86400, seconds: null, unitCoins: 50, costCoins: null },
] }

test('overview uses calendar-day signed results and keeps estimates out of actual expenses', () => {
  const result = buildOverview(entries, cards, '2024-02')
  expect(result.days).toHaveLength(29)
  expect(result.days[0]).toEqual({ day: 1, income: 1200n, expense: 0n, net: 1200n })
  expect(result.days[23].net).toBe(-1500n)
  expect(result.totals).toEqual({ count: 2, incomeCoins: 1200n, expenseCoins: 1500n, netCoins: -300n })
  expect(result.estimatedCoins).toBe(300n)
  expect(result.completeSessions).toBe(1)
  expect(result.active).toBe(1)
})

test('overview displays signed chart values, keyboard-readable data, and links to the ledger', async ({ page }) => {
  await page.exposeFunction('overviewTestInvoke', (command: string, payload?: { month?: string }) => {
    if (command === 'list_earnings_month') return entries.filter(({ occurredOn }) => occurredOn.startsWith(payload?.month ?? ''))
    if (command === 'list_point_cards') return cards
    if (command === 'list_account_entries' && payload?.month === '2024-02') return [
      { currency: 'cny', direction: 'income', amount: 1005, fee: 50 },
      { currency: 'coin', direction: 'expense', amount: 390, fee: 0 },
    ]
    if (command === 'list_characters') return [{ draft: { id: 'r', level: 100, name: '少侠', archived: false } }]
    if (command === 'list_goals') return [{ draft: { kind: 'character', metric: null, memberIds: ['r'], target: 100 } }]
    return []
  })
  await page.addInitScript(() => {
    const host = window as unknown as { overviewTestInvoke: (command: string, payload: unknown) => Promise<unknown> }
    Object.assign(window, {
      isTauri: true,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: () => 1, invoke: (command: string, payload: unknown) => host.overviewTestInvoke(command, payload),
      },
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
    })
  })
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '梦幻助手' }).click()
  await page.getByRole('navigation', { name: '梦幻助手二级导航' }).getByRole('button', { name: '总览' }).press('Enter')
  const view = page.getByRole('region', { name: '总览', exact: true })
  await view.getByLabel('统计月份').fill('2024-02')
  const metrics = view.getByRole('region', { name: '月度经营汇总' })
  await expect(metrics.getByText('-300 币')).toBeVisible()
  await expect(metrics.getByText('300 币', { exact: true })).toBeVisible()
  await expect(view.getByRole('region', { name: '点卡口径' })).toContainText('不从实际净收益中扣除')
  const account = view.getByRole('region', { name: '账号独立收支' })
  await expect(account.getByRole('row', { name: '人民币 ¥9.55 ¥0.00 ¥9.55' })).toBeVisible()
  await expect(account.getByRole('row', { name: '梦幻币 0 币 390 币 -390 币' })).toBeVisible()
  await expect(view.getByRole('region', { name: '养成进度' })).toContainText('1 个未归档角色 · 1 / 1 项目标达标')
  await view.getByText('查看每日收支明细').press('Enter')
  await expect(view.getByRole('row', { name: '24 日 0 1,500 -1,500' })).toBeVisible()
  expect(await view.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await view.getByLabel('统计月份').fill('2024-04')
  await expect(view.getByText('本月尚无账目。')).toBeVisible()
  await view.getByRole('button', { name: '打开收益账本' }).click()
  await expect(page.getByRole('region', { name: '收益账本', exact: true })).toBeVisible()
})
