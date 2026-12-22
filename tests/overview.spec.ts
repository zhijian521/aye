import { expect, test } from '@playwright/test'
import { minimumViewport } from './fixtures/desktop-viewport'

import type { EarningsEntry, PointCardMonth } from '../src/contracts/earnings'
import { today } from '../src/features/fantasy-assistant/earnings/earnings-ledger'
import { buildOverview, buildRecentWeek, recentOverviewRanges } from '../src/features/fantasy-assistant/overview/overview'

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

test('recent statistics use seven calendar days and clamp the previous month without duplicating sessions', () => {
  const march = recentOverviewRanges('2024-03-03')
  expect(march.dates).toEqual(['2024-02-26', '2024-02-27', '2024-02-28', '2024-02-29', '2024-03-01', '2024-03-02', '2024-03-03'])
  expect(recentOverviewRanges('2024-03-31').monthFrom).toBe('2024-02-29')
  const quick = { ...entries[2], quick: { name: '合成物品', quantity: 1, unitCoins: 1300 } }
  const finished = { ...cards, sessions: [{ ...cards.sessions[0], occurredOn: '2024-02-29' }, cards.sessions[2]] }
  const result = buildRecentWeek([...entries, quick], [finished, finished], march.dates)
  expect(result.days[4]).toMatchObject({ day: '2024-03-01', net: 2600n, quick: 1300n, count: 2 })
  expect(result.totals).toMatchObject({ quick: 1300n, cost: 300n, seconds: 3600 })
  const purchase = { ...entries[1], occurredOn: '2024-02-29', quick: { name: '宝石', quantity: 1, unitCoins: 1500 } }
  const withExpense = buildRecentWeek([...entries, quick, purchase], [], march.dates)
  expect(withExpense.totals).toMatchObject({ quickCount: 2, quick: -200n, net: 1100n })
  expect(withExpense.days[3]).toMatchObject({ day: purchase.occurredOn, quick: -1500n, net: -1500n })
})

test('overview displays signed chart values, keyboard-readable data, and links to the ledger', async ({ page }) => {
  let failGoals = false
  let linked = false
  const monthReads = new Map<string, number>()
  const recent: EarningsEntry[] = []
  await page.exposeFunction('overviewTestInvoke', (command: string, payload?: { month?: string }) => {
    if (payload?.month) {
      const key = `${command}/${payload.month}`
      monthReads.set(key, (monthReads.get(key) ?? 0) + 1)
    }
    if (command === 'list_earnings_month') return [...entries, ...recent].filter(({ occurredOn }) => occurredOn.startsWith(payload?.month ?? ''))
    if (command === 'list_point_cards') return linked ? { ...cards, roleLinks: [{ roleId: 'r', characterId: 'r' }] } : cards
    if (command === 'list_account_entries' && payload?.month === '2024-02') return [
      { currency: 'cny', direction: 'income', amount: 1005, fee: 50 },
      { currency: 'coin', direction: 'expense', amount: 390, fee: 0 },
    ]
    if (command === 'list_characters') return [{ draft: { id: 'r', level: 100, name: '少侠' } }]
    if (command === 'list_goals' && failGoals) throw new Error('goals unavailable')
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
  await page.setViewportSize(minimumViewport)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const entry = page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '梦幻助手', exact: true })
  await entry.click()
  await page.getByRole('navigation', { name: '梦幻助手二级导航' }).getByRole('button', { name: '收益账本' }).click()
  const summary = page.getByRole('region', { name: '今日收益' })
  await expect(summary.getByText('0 件', { exact: true })).toBeVisible()
  await expect(summary.getByRole('button', { name: /在线时长/ })).toBeEnabled()
  const previousReads = new Map(monthReads)
  for (const direction of ['income', 'expense'] as const) {
    recent.push({ id: direction, direction, occurredOn: today(direction === 'income' ? -1 : 0), amountCoins: 100,
      note: '', quick: { name: '宝石', quantity: 1, unitCoins: 100 } })
  }
  await entry.press('ArrowRight')
  await page.getByRole('navigation', { name: '梦幻助手二级导航' }).getByRole('button', { name: '总览' }).press('Enter')
  const view = page.getByRole('region', { name: '总览', exact: true })
  for (const region of ['近一周', '经营收支', '快捷操作', '收益趋势', '我的队伍']) {
    await expect(view.getByRole('region', { name: region, exact: true })).toBeVisible()
  }
  const monthPicker = view.getByLabel('统计月份', { exact: true })
  const currentMonth = today().slice(0, 7)
  await expect(view.getByRole('region', { name: '近一周' }).getByRole('radiogroup').getByText('速记净额')).toBeVisible()
  const period = view.getByRole('radiogroup', { name: '经营周期' })
  await period.getByRole('radio', { name: '今日' }).press('ArrowRight')
  await expect(period.getByRole('radio', { name: '近一个月' })).toBeChecked()
  await expect(view.getByRole('region', { name: '经营收支' }).getByText('人民币', { exact: true })).toBeVisible()
  for (const cmd of ['list_earnings_month', 'list_point_cards', 'list_account_entries']) {
    const key = `${cmd}/${currentMonth}`
    expect(monthReads.get(key)).toBe((previousReads.get(key) ?? 0) + 1)
  }
  const chart = view.getByRole('region', { name: '收益趋势', exact: true })
  await expect(chart.getByRole('button', { name: today() + ' · -100 币' })).toBeVisible()
  const yesterday = chart.getByRole('button', { name: today(-1) + ' · 100 币' })
  await yesterday.press('Enter')
  await expect(yesterday).toHaveAttribute('aria-pressed', 'true')
  const trend = chart.getByRole('radiogroup')
  await trend.getByRole('radio', { name: '账本净额' }).press('ArrowRight')
  await expect(trend.getByRole('radio', { name: '速记净额' })).toBeChecked()
  await trend.getByRole('radio', { name: '速记净额' }).press('ArrowRight')
  await expect(trend.getByRole('radio', { name: '时长' })).toBeChecked()
  await chart.getByRole('button', { name: '七日明细' }).press('Enter')
  await expect(page.getByRole('dialog', { name: '七日明细' }).getByRole('row', { name: today() + ' -100 币 -100 币 00:00 0 币' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(chart.getByRole('button', { name: '七日明细' })).toBeFocused()
  await expect(view.getByRole('region', { name: '养成进度' })).toContainText('1 个角色 · 1 / 1 项目标达标')
  const review = view.getByRole('button', { name: '月度复盘' })
  await review.press('Enter')
  const report = page.getByRole('dialog', { name: '月度复盘' })
  await monthPicker.fill('2024-02')
  const metrics = report.getByRole('region', { name: '月度经营汇总' })
  await expect(metrics.getByText('-300 币')).toBeVisible()
  await expect(metrics.getByText('300 币', { exact: true })).toBeVisible()
  await expect(report.getByRole('region', { name: '点卡口径' })).toContainText('不从实际净收益中扣除')
  const account = report.getByRole('region', { name: '经营收支' })
  await expect(account.getByRole('row', { name: '人民币 ¥9.55 ¥0.00 ¥9.55' })).toBeVisible()
  await expect(account.getByRole('row', { name: '梦幻币 0 币 390 币 -390 币' })).toBeVisible()
  await report.getByText('查看每日收支明细').press('Enter')
  await expect(report.getByRole('row', { name: '24 日 0 1,500 -1,500' })).toBeVisible()
  expect(await view.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await view.getByLabel('统计月份', { exact: true }).fill('2024-04')
  await expect(view.getByText('本月尚无账目。')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(review).toBeFocused()
  await view.getByRole('button', { name: '配置入口' }).press('Enter')
  const config = page.getByRole('dialog', { name: '配置入口' })
  await config.getByRole('switch', { name: '物价行情' }).press('Space')
  await config.getByRole('button', { name: '保存', exact: true }).press('Enter')
  await expect(view.getByRole('button', { name: '物价行情', exact: true })).toBeVisible()
  await view.getByRole('button', { name: '打开收益账本' }).click()
  await expect(page.getByRole('region', { name: '收益账本', exact: true })).toBeVisible()
  await entry.press('ArrowRight')
  await page.getByRole('navigation', { name: '梦幻助手二级导航' }).getByRole('button', { name: '总览' }).press('Enter')
  await review.press('Enter')
  await expect(monthPicker).toHaveValue('2024-04')
  await expect(report.getByText('本月尚无账目。')).toBeVisible()
  await page.keyboard.press('Escape')
  failGoals = true
  await view.getByRole('button', { name: '重新读取' }).click()
  await expect(view.getByText('无法读取角色或目标进度。')).toBeVisible()
  await expect(view.getByRole('region', { name: '我的队伍' }).getByRole('button', { name: '少侠' })).toBeVisible()
  await expect(view.getByRole('button', { name: '物价行情', exact: true })).toBeVisible()
  linked = true
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(view.getByRole('region', { name: '我的队伍' }).getByText('在线', { exact: true })).toBeVisible()
  await review.press('Enter')
  await expect(monthPicker).toHaveValue('2024-04')
})
