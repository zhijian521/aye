import { expect, test } from '@playwright/test'
import { minimumViewport } from './fixtures/desktop-viewport'

import type { EarningsEntry } from '../src/contracts/earnings'
import type { AccountEntry, PricePoint, StockChange, StockItem } from '../src/contracts/economy'
import { accountTotals, estimateLegacyConsignment, formatMoney, parseMoney } from '../src/features/fantasy-assistant/economy/money'

test('parses yuan as cents without rounding and never crosses currency totals', () => {
  expect(parseMoney('10.05', 'cny')).toBe(1005)
  expect(parseMoney('10.005', 'cny')).toBeUndefined()
  expect(parseMoney('1.00', 'coin')).toBeUndefined()
  expect(parseMoney('9007199254740991', 'coin')).toBe(Number.MAX_SAFE_INTEGER)
  expect(parseMoney('90071992547409.92', 'cny')).toBeUndefined()
  const base = { id: 'x', day: '2026-12-01', name: '物品', category: '材料', direction: 'income', channel: '', note: '' } as const
  const totals = accountTotals([{ ...base, currency: 'coin', amount: 50, fee: 0 }, { ...base, currency: 'cny', amount: 1005, fee: 50 }])
  expect(totals.coin.income).toBe(50n)
  expect(totals.cny.income).toBe(955n)
  expect(formatMoney(-50n, 'cny')).toBe('−¥0.50')
  expect(estimateLegacyConsignment(1005, 'coin')).toBe(51)
  expect(estimateLegacyConsignment(10_000_000, 'item')).toBe(100_000)
  expect(estimateLegacyConsignment(10_000_000, 'coin')).toBe(500_000)
})

test('warehouse trades persist their snapshot and prices stay in a separate ledger', async ({ page }) => {
  const stock: StockItem[] = []
  const entries: AccountEntry[] = []
  const points: PricePoint[] = []
  const quick: EarningsEntry[] = []
  type Payload = { preset?: unknown; change?: StockChange; month?: string; entry?: AccountEntry | EarningsEntry; point?: PricePoint; id?: string }
  await page.exposeFunction('economyTestInvoke', (cmd: string, request: Payload = {}) => {
    if (cmd === 'list_point_cards') return { roles: [], unitCoins: 50, sessions: [] }
    if (cmd === 'save_earnings_entry' && request.entry && 'quick' in request.entry) {
      expect(request.preset).toBeUndefined()
      quick.push(request.entry)
    }
    if (cmd === 'list_stock_items') return stock
    if (cmd === 'list_account_entries') return entries.filter(({ day }) => day.startsWith(request.month!))
    if (cmd === 'list_market_prices') return points.toSorted((a, b) => b.day.localeCompare(a.day))
    if (cmd === 'change_stock_item' && request.change) {
      const { itemId, name, category, delta } = request.change
      stock.push({ id: itemId, name, category, quantity: delta })
    }
    if (cmd === 'record_account_entry' && request.entry && 'category' in request.entry) {
      const row = request.entry
      const item = stock.find(({ id }) => id === row.stock?.id)!
      item.quantity -= row.stock!.quantity
      entries.push(row)
    }
    if (cmd === 'record_market_price' && request.point) points.push(request.point)
    if (cmd === 'correct_market_price' && request.point) points[points.findIndex(({ id }) => id === request.point!.id)] = request.point
    if (cmd === 'remove_market_price') points.splice(points.findIndex(({ id }) => id === request.id), 1)
    return []
  })
  await page.addInitScript(() => {
    const host = window as unknown as { economyTestInvoke: (cmd: string, payload: unknown) => Promise<unknown> }
    Object.assign(window, {
      isTauri: true, __TAURI_INTERNALS__: { metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } }, transformCallback: () => 1,
        invoke: (cmd: string, payload: unknown) => host.economyTestInvoke(cmd, payload) }, __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
    })
  })
  await page.setViewportSize(minimumViewport)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '梦幻助手' }).click()
  const nav = page.getByRole('navigation', { name: '梦幻助手二级导航' })
  await nav.getByRole('button', { name: '仓库' }).press('Enter')
  await page.getByRole('button', { name: '新物品入库' }).press('Enter')
  const add = page.getByRole('dialog', { name: '调整库存' })
  await expect(add.getByLabel('项目名称')).toBeFocused()
  await add.getByLabel('项目名称').fill('宝石')
  await add.getByLabel('分类').fill('材料')
  await add.getByLabel('库存增减（出库填负数）').fill('3')
  await add.getByRole('button', { name: '保存记录' }).click()
  await expect(page.getByText('库存 3 件')).toBeVisible()
  await page.getByRole('button', { name: '登记卖出' }).click()
  const sale = page.getByRole('dialog', { name: '新增收支流水' })
  await sale.getByLabel('币种').selectOption('cny')
  await sale.getByLabel('总金额（手续费前）').fill('10.05')
  await sale.getByLabel('渠道（可填藏宝阁）').fill('藏宝阁')
  await sale.getByText('用旧规则试算手续费').click()
  await sale.getByRole('button', { name: '将 ¥0.51 填入手续费' }).click()
  await expect(sale.getByLabel('实际手续费（人民币）')).toHaveValue('0.51')
  await sale.getByLabel('实际手续费（人民币）').fill('0.05')
  await expect(sale.getByText(/净到手：¥10.00/)).toBeVisible()
  await sale.getByRole('button', { name: '保存记录' }).click()
  await expect(page.getByText('库存 2 件')).toBeVisible()
  await page.getByRole('button', { name: '梦幻助手', exact: true }).press('ArrowRight')
  await nav.getByRole('button', { name: '经营收支' }).press('Enter')
  const accounts = page.getByRole('region', { name: '经营收支', exact: true })
  await expect(accounts.getByLabel('本月分币种汇总').getByText('¥10.00', { exact: true })).toHaveCount(2)
  await expect(accounts.getByLabel('本月分币种汇总')).toContainText('0 币')
  await accounts.getByRole('button', { name: '点卡充值' }).click()
  await expect(sale.getByLabel('分类')).toHaveValue('点卡充值')
  await expect(sale.getByLabel('收支方向')).toHaveValue('expense')
  await expect(sale.getByLabel('币种')).toHaveValue('cny')
  await sale.getByRole('button', { name: '关闭弹窗' }).click()
  await accounts.getByRole('button', { name: '历史', exact: true }).click()
  const accountHistory = page.getByRole('dialog', { name: '收支历史' })
  await expect(accountHistory.getByRole('list')).toContainText('宝石')
  const historyMonth = accountHistory.getByLabel('账目月份', { exact: true })
  await historyMonth.fill((await historyMonth.inputValue()) === '2024-02' ? '2024-01' : '2024-02')
  await expect(accountHistory.getByText('没有符合条件的收支流水。')).toBeVisible()
  await accountHistory.getByRole('button', { name: '关闭弹窗' }).click()
  await expect(accounts.getByLabel('本月分币种汇总').getByText('¥10.00', { exact: true })).toHaveCount(2)
  expect(entries[0]).toMatchObject({ name: '宝石', amount: 1005, fee: 5, stock: { quantity: 1 } })
  await accounts.getByRole('button', { name: '仓库', exact: true }).click()
  const warehouse = page.getByRole('dialog', { name: '仓库' })
  await expect(warehouse.getByRole('article')).toContainText('库存 2 件')
  await warehouse.getByRole('button', { name: '调整库存' }).click()
  await expect(page.getByRole('dialog', { name: '调整库存' }).getByLabel('项目名称')).toHaveValue('宝石')
  await page.keyboard.press('Escape')
  await expect(warehouse.getByRole('button', { name: '调整库存' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(accounts.getByRole('button', { name: '仓库', exact: true })).toBeFocused()
  await page.getByRole('button', { name: '梦幻助手', exact: true }).press('ArrowRight')
  await nav.getByRole('button', { name: '物价行情' }).press('Enter')
  await page.getByRole('button', { name: '记录行情' }).click()
  const price = page.getByRole('dialog', { name: '新增物价记录' })
  await price.getByLabel('项目名称').fill('宝石')
  await price.getByLabel('分类').fill('材料')
  await price.getByLabel('服务器').fill('合成测试服')
  await expect(price.getByLabel('记录日期', { exact: true })).toHaveCSS('min-block-size', '48px')
  await expect(price.getByLabel('单价')).toHaveCSS('text-align', 'center')
  await price.getByLabel('单价').fill('11')
  await price.getByRole('button', { name: '保存记录' }).click()
  const priceCard = page.getByRole('article').filter({ has: page.getByRole('heading', { name: '宝石' }) })
  await expect(priceCard.getByText('11 币', { exact: true })).toBeVisible()
  await priceCard.getByRole('button', { name: '记价' }).click()
  const older = page.getByRole('dialog', { name: '新增物价记录' })
  await older.getByLabel('记录日期', { exact: true }).fill('2024-02-29')
  await older.getByLabel('单价').fill('10')
  await older.getByLabel('备注').fill('过往行情')
  await older.getByRole('button', { name: '保存记录' }).click()
  await expect(priceCard.getByText('▲ 10%')).toBeVisible()
  await expect(priceCard.getByRole('img', { name: /最近 2 笔价格/ })).toBeVisible()
  await expect(priceCard.getByText(/· 2 条/)).toBeVisible()
  await page.getByLabel('搜索物品').fill('过往行情')
  await expect(priceCard).toBeVisible()
  await page.getByRole('button', { name: '重置筛选' }).click()
  await priceCard.getByRole('button', { name: '历史' }).press('Enter')
  const priceHistory = page.getByRole('dialog', { name: '宝石 · 物价历史' })
  await expect(priceHistory.getByRole('list')).toContainText('11 币')
  const oldQuote = priceHistory.getByRole('listitem').filter({ hasText: '2024-02-29' })
  await oldQuote.getByRole('button', { name: '更正行情' }).press('Enter')
  const correction = page.getByRole('dialog', { name: '更正物价记录' })
  await expect(correction.getByLabel('单价')).toBeFocused()
  await expect(correction.getByLabel('币种')).toBeDisabled()
  await expect(correction.getByLabel('单价')).toHaveValue('10')
  await correction.getByLabel('单价').fill('8')
  await correction.getByRole('button', { name: '保存记录' }).click()
  await expect(oldQuote).toContainText('8 币')
  await expect(oldQuote.getByRole('button', { name: '更正行情' })).toBeFocused()
  expect(points).toHaveLength(2)
  await page.keyboard.press('Escape')
  await expect(priceCard.getByRole('button', { name: '历史' })).toBeFocused()
  expect(entries[0].amount).toBe(1005)
  const region = page.getByRole('region', { name: '物价行情', exact: true })
  expect(await region.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await region.getByRole('button', { name: '带入物品速记' }).click()
  const earnings = page.getByRole('region', { name: '收益账本', exact: true })
  await expect(earnings.getByText(/行情参考：宝石/)).toBeVisible()
  expect(quick).toHaveLength(0)
  await earnings.getByRole('button', { name: '按参考价填写' }).click()
  const receipt = page.getByRole('dialog', { name: '宝石', exact: true })
  await expect(receipt.getByLabel('单价（梦幻币）')).toHaveValue('11')
  await receipt.getByLabel('单价（梦幻币）').fill('13')
  await receipt.getByRole('button', { name: /记收入/ }).click()
  await expect(receipt).toBeHidden()
  expect(quick[0]).toMatchObject({ amountCoins: 13, quick: { name: '宝石', unitCoins: 13 } })
  expect(points[0].amount).toBe(11)
})
