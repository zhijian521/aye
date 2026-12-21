import { expect, test, type Page } from '@playwright/test'
import { minimumViewport, standardViewport } from './fixtures/desktop-viewport'

import type { EarningsEntry } from '../src/contracts/earnings'
import type { AccountEntry, MarketItem, PricePoint, StockChange, StockItem } from '../src/contracts/economy'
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
  await page.getByRole('button', { name: '新增物品' }).click()
  const price = page.getByRole('dialog', { name: '新增物品' })
  await price.getByLabel('物品名称').fill('宝石')
  await price.getByRole('button', { name: '自定义分类' }).click()
  await price.getByLabel('分类', { exact: true }).fill('材料')
  await price.getByLabel('区服', { exact: true }).fill('合成测试服')
  await expect(price.getByLabel('记录日期', { exact: true })).toHaveCSS('min-block-size', '48px')
  await expect(price.getByLabel('单价')).toHaveCSS('text-align', 'center')
  await price.getByLabel('单价').fill('11')
  await price.getByRole('button', { name: '保存记录' }).click()
  const priceCard = page.getByRole('article').filter({ has: page.getByRole('heading', { name: '宝石' }) })
  await expect(priceCard.getByText('11 币', { exact: true })).toBeVisible()
  await priceCard.getByRole('button', { name: '记价' }).click()
  const older = page.getByRole('dialog', { name: '记价' })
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
  const correction = page.getByRole('dialog', { name: '更正报价' })
  await expect(correction.getByLabel('单价')).toBeFocused()
  await expect(correction.getByLabel('币种')).toHaveCount(0)
  await expect(correction).toContainText('合成测试服 · 材料 · 梦幻币')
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
  await priceCard.getByRole('button', { name: '速记', exact: true }).click()
  await page.getByRole('button', { name: '带入物品速记' }).click()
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

type MarketRequest = {
  item?: MarketItem
  point?: PricePoint
  id?: string
  remove?: boolean
  fixed?: { id: string; previous?: number }
  entry?: EarningsEntry
}

async function setupMarket(page: Page, items: MarketItem[] = [], points: PricePoint[] = []) {
  const records: MarketRequest[] = []
  const earnings: EarningsEntry[] = []
  let fail = ''
  await page.exposeFunction('marketInvoke', (cmd: string, payload: MarketRequest = {}) => {
    if (cmd === 'list_market_items') return items
    if (cmd === 'list_market_prices') return points.toSorted((a, b) => b.day.localeCompare(a.day))
    if (cmd === 'list_point_cards') return { roles: [{ id: 'r', name: '小鱼' }], sessions: [], unitCoins: 50 }
    if (cmd === 'list_quick_items') return [{ id: 'old', name: '120级珍珠', unitCoins: 100 }]
    if (cmd === 'list_quick_entries_for_day') return earnings
    if (cmd === 'save_earnings_entry' && payload.entry) earnings.push(payload.entry)
    if (cmd === 'remove_market_price') points.splice(points.findIndex(p => p.id === payload.id), 1)
    if (cmd === 'record_market_price' && payload.point) {
      records.push(payload)
      if (fail === cmd) {
        fail = ''
        throw new Error('unavailable')
      }
      points.unshift(payload.point)
    }
    const item = payload.item
    if ((cmd === 'save_market_item' || cmd === 'record_market_price') && item) {
      const i = items.findIndex(p => p.name === item.name && p.category === item.category && p.server === item.server && p.currency === item.currency)
      if (i >= 0) items.splice(i, 1)
      if (!payload.remove) items.unshift(item)
    }
    return []
  })
  await page.addInitScript(() => {
    const host = window as unknown as { marketInvoke: (cmd: string, payload: unknown) => Promise<unknown> }
    Object.assign(window, {
      isTauri: true, __TAURI_INTERNALS__: { metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: () => 1, invoke: (cmd: string, payload: unknown) => host.marketInvoke(cmd, payload) },
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
    })
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const open = async () => {
    await page.goto('/')
    await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '梦幻助手' }).click()
    await page.getByRole('navigation', { name: '梦幻助手二级导航' }).getByRole('button', { name: '物价行情' }).press('Enter')
  }
  await open()
  return { open, records, earnings, items, points, failNextPrice() { fail = 'record_market_price' } }
}

test('market matches level names and pet aliases, saves a manual icon and restores automatic matching', async ({ page }) => {
  await page.setViewportSize(minimumViewport)
  const { items, open } = await setupMarket(page)
  await page.getByRole('button', { name: '新增物品' }).click()
  const dialog = page.getByRole('dialog', { name: '新增物品' })
  const name = dialog.getByLabel('物品名称')
  const chooser = dialog.getByRole('button', { name: '选择图标', exact: true })
  await expect(name).toBeFocused()
  await name.fill('120级珍珠')
  await expect(chooser).toContainText('珍珠')
  const pearl = await chooser.locator('img').getAttribute('src')
  await expect(dialog.getByLabel('分类', { exact: true })).toHaveValue('装备 · 材料')
  await name.fill('稀有宠物持国')
  await expect(chooser).toContainText('持国巡守')
  await expect(chooser.locator('img')).toHaveAttribute('src', /pet-2242\.webp$/)
  await name.fill('未收录的收藏品')
  await expect(chooser).toContainText('默认图标')
  await expect(dialog.getByLabel('分类', { exact: true })).toHaveValue('其他')
  const fallback = await chooser.locator('img').getAttribute('src')
  expect(pearl).not.toEqual(fallback)
  await name.fill('120级珍珠')
  await dialog.getByLabel('区服', { exact: true }).fill('紫禁城')
  await chooser.press('Enter')
  const search = page.getByRole('searchbox', { name: '搜索图标' })
  await expect(search).toBeFocused()
  await search.fill('未收录的收藏品')
  await search.press('Enter')
  await expect(page.getByText('没有匹配的图标')).toBeVisible()
  await search.fill('持国')
  await page.getByRole('button', { name: '持国巡守', exact: true }).press('Enter')
  await expect(chooser).toBeFocused()
  await expect(name).toHaveValue('120级珍珠')
  await dialog.getByRole('button', { name: '保存记录' }).click()
  const card = page.getByRole('article', { name: '120级珍珠' })
  await expect(card).toContainText('未记价')
  expect(items[0]).toMatchObject({ iconId: 'pet-2242', name: '120级珍珠', server: '紫禁城' })
  await open()
  await expect(card.locator('img')).toHaveAttribute('src', /pet-2242\.webp$/)
  await expect.poll(() => card.locator('img').evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  await card.getByRole('button', { name: '历史' }).click()
  const history = page.getByRole('dialog', { name: /物价历史/ })
  await history.getByRole('button', { name: '选择图标' }).click()
  await expect(search).toBeFocused()
  await page.getByRole('button', { name: '自动匹配' }).click()
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(history.locator('img')).toHaveAttribute('src', pearl!)
  expect(items[0].iconId).toBe('')
  await history.getByRole('button', { name: '移除物品' }).click()
  await page.getByRole('button', { name: '确认删除' }).click()
  await expect(card).toHaveCount(0)
  expect(items).toHaveLength(0)
})

const pearlItem: MarketItem = { name: '120级珍珠', category: '材料', server: '紫禁城', currency: 'coin', iconId: '' }

test('empty market items accept same-day quotes, retry safely and keep the original expense after repricing', async ({ page }) => {
  const { records, points, earnings, failNextPrice } = await setupMarket(page, [pearlItem])
  const card = page.getByRole('article', { name: pearlItem.name })
  const edit = page.getByRole('dialog', { name: '记价' })
  const save = edit.getByRole('button', { name: '保存记录' })
  await card.getByRole('button', { name: '记价' }).click()
  await edit.getByLabel('单价', { exact: true }).fill('820000')
  await save.click()
  await expect(card).toContainText('首次')
  expect(records[0].fixed).toBeUndefined()
  await card.getByRole('button', { name: '速记' }).click()
  const quick = page.getByRole('dialog', { name: '带入收益账本' })
  await quick.getByRole('button', { name: '增加数量' }).click()
  await quick.getByLabel('收支方向').selectOption('expense')
  await quick.getByLabel('角色', { exact: true }).selectOption('r')
  await expect(quick).toContainText('1,640,000 币')
  await quick.getByRole('button', { name: '记入账本' }).click()
  await expect(quick).toBeHidden()
  await card.getByRole('button', { name: '记价' }).click()
  await edit.getByLabel('单价', { exact: true }).fill('902000')
  await edit.getByText(/同步同名物品的账本固定价/).click()
  failNextPrice()
  await save.click()
  await expect(edit.getByRole('alert')).toContainText('保存结果未确认')
  await expect(edit.getByLabel('单价', { exact: true })).toBeDisabled()
  await edit.getByRole('button', { name: '原样重试' }).click()
  await expect(card).toContainText('▲ 10%')
  expect(records[1]).toEqual(records[2])
  expect(records[1].fixed).toEqual({ id: 'old', previous: 100 })
  expect(points).toHaveLength(2)
  expect(earnings[0]).toMatchObject({ direction: 'expense', amountCoins: 1640000, quick: { roleId: 'r', quantity: 2, unitCoins: 820000 } })
  await page.getByRole('button', { name: '今日速记明细' }).click()
  await expect(page.getByRole('dialog')).toContainText('−1,640,000 币')
  await page.keyboard.press('Escape')
  await card.getByRole('button', { name: '历史' }).click()
  const history = page.getByRole('dialog', { name: /物价历史/ })
  await expect(history.locator('circle')).toHaveCount(1)
  await expect(history).toContainText('均价 90.2 万')
  for (const text of ['820,000 币', '暂无报价']) {
    await history.getByRole('button', { name: '删除行情' }).first().click()
    await page.getByRole('button', { name: '确认删除' }).click()
    await expect(history).toContainText(text)
  }
  expect(points).toHaveLength(0)
  await page.keyboard.press('Escape')
  await expect(card).toContainText('未记价')
  await expect(card.getByRole('button', { name: '速记' })).toHaveCount(0)
})

test('market and goal summaries align, with four compact price cards per row at desktop widths', async ({ page }) => {
  await page.setViewportSize(standardViewport)
  const items = Array.from({ length: 5 }, (_, i) => ({ ...pearlItem, name: '珍珠' + i }))
  const points = items.flatMap(({ name, category, currency, server }, i) => [43550000, 43550100].map((amount, j) => ({
    name, category, currency, server, day: '2025-05-01', time: '11:45', id: i + '-' + j, amount, note: '',
  })))
  await setupMarket(page, items, points)
  const summary = page.locator('.panorama.is-raised')
  const cards = page.locator('.market-card')
  const measure = () => summary.evaluate(el => {
    const style = getComputedStyle(el)
    return { height: el.getBoundingClientRect().height, shadow: style.boxShadow, background: style.background,
      left: getComputedStyle(el, '::after').backgroundImage, right: getComputedStyle(el, '::before').backgroundImage }
  })
  const sizes = [minimumViewport, standardViewport]
  const market = []
  await expect(cards).toHaveCount(5)
  await page.evaluate(() => document.fonts.ready)
  for (const size of sizes) {
    await page.setViewportSize(size)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const panel = await measure()
    expect(panel.shadow).not.toBe('none')
    expect(panel.left).not.toBe('none')
    expect(panel.right).toBe(panel.left)
    market.push(panel)
    const rows = await cards.evaluateAll(els => els.map(el => el.getBoundingClientRect().top))
    expect(new Set(rows.slice(0, 4)).size).toBe(1)
    expect(rows[4]).toBeGreaterThan(rows[0])
    expect(await cards.first().evaluate(el => {
      const horizontal = (selector: string) => {
        const children = Array.from(el.querySelector(selector)!.children).map(child => child.getBoundingClientRect())
        return Math.max(...children.map(r => r.top)) < Math.min(...children.map(r => r.bottom))
      }
      return el.scrollWidth <= el.clientWidth && horizontal('.quote') && horizontal('footer')
    })).toBe(true)
  }
  const history = cards.first().getByRole('button', { name: '历史' })
  await expect(history).toHaveAccessibleDescription(/2025-05-01 · 11:45 · 2 条/)
  await page.getByRole('navigation', { name: '梦幻助手二级导航' }).getByRole('button', { name: '养成目标' }).press('Enter')
  await expect(summary.getByRole('heading', { name: '全队剩余资源' })).toBeVisible()
  for (const [i, size] of sizes.entries()) {
    await page.setViewportSize(size)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const { left, right, ...surface } = await measure()
    expect(left).toBe(right)
    expect(left).not.toBe(market[i].left)
    expect(market[i]).toMatchObject(surface)
  }
})

test('market scopes filters, pagination and ordering by server and currency', async ({ page }) => {
  const second = { ...pearlItem, server: '长安城' }
  const yuan = { ...pearlItem, currency: 'cny' as const }
  const extra = Array.from({ length: 12 }, (_, i) => ({ ...pearlItem, name: '物品' + i, category: '其他' }))
  const points = [pearlItem, second, yuan].map(({ name, category, currency, server }, i) => ({
    name, category, currency, server, day: '2025-05-01', id: String(i), amount: (i + 1) * 105, note: '',
  }))
  const { open } = await setupMarket(page, [pearlItem, second, yuan, ...extra], points)
  const region = page.getByRole('region', { name: '物价行情', exact: true })
  const cards = region.getByRole('article')
  await expect(cards).toHaveCount(12)
  const pagination = region.getByRole('navigation', { name: '行情记录' })
  await pagination.getByRole('button', { name: '下一页' }).click()
  await expect(cards).toHaveCount(2)
  await region.getByLabel('区服', { exact: true }).selectOption('紫禁城')
  await region.getByLabel('分类', { exact: true }).selectOption('材料')
  await expect(cards).toHaveCount(1)
  await expect(cards.first()).toContainText('105 币')
  await region.getByLabel('区服', { exact: true }).selectOption('长安城')
  await expect(cards.first()).toContainText('210 币')
  await region.getByRole('radio', { name: '人民币' }).press('Space')
  await expect(cards).toHaveCount(0)
  await region.getByLabel('区服', { exact: true }).selectOption('紫禁城')
  await expect(cards.first()).toContainText('¥3.15')
  await expect(cards.first().getByRole('button', { name: '速记' })).toHaveCount(0)
  await region.getByRole('radio', { name: '梦幻币' }).press('Space')
  await region.getByRole('radio', { name: '列表视图' }).press('Space')
  const handle = cards.first().getByRole('button', { name: pearlItem.name })
  await handle.press('Space')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Space')
  await expect(cards.first()).toHaveAccessibleName('物品0')
  await cards.nth(1).getByRole('button', { name: '置顶' }).click()
  await expect(cards.first()).toHaveAccessibleName(pearlItem.name)
  await open()
  await expect(region.getByRole('radio', { name: '列表视图' })).toBeChecked()
  await expect(cards.first().getByRole('button', { name: '取消置顶' })).toBeVisible()
})

test('market servers can be added before pricing, switched, and removed only while unused', async ({ page }) => {
  await page.setViewportSize(minimumViewport)
  const { open, items } = await setupMarket(page, [pearlItem])
  const region = page.getByRole('region', { name: '物价行情', exact: true })
  const addServer = region.getByRole('button', { name: '添加区服', exact: true })
  const modal = page.getByRole('dialog', { name: '添加区服' })
  const input = modal.getByLabel('区服名称')
  const filter = region.getByRole('combobox', { name: '区服', exact: true })
  await addServer.press('Enter')
  await expect(input).toBeFocused()
  await input.fill('   ')
  await expect(modal.getByRole('button', { name: '添加区服' })).toBeDisabled()
  await input.fill('  长安城  ')
  await input.press('Enter')
  await expect(filter).toHaveValue('长安城')
  await expect(region.locator('.stat img')).toHaveCount(4)
  await expect.poll(() => region.locator('.stat img').evaluateAll(images => images.every(img => (img as HTMLImageElement).naturalWidth > 0))).toBe(true)
  await expect(addServer).toBeFocused()
  await expect(region.getByText('暂无物品')).toBeVisible()
  expect(items).toHaveLength(1)
  await open()
  await expect(filter).toHaveValue('长安城')
  await addServer.click()
  await input.fill('长安城')
  await modal.getByRole('button', { name: '切换区服' }).click()
  await expect(filter.locator('option').filter({ hasText: '长安城' })).toHaveCount(1)
  await region.getByRole('button', { name: '新增物品' }).click()
  const item = page.getByRole('dialog', { name: '新增物品' })
  const choice = item.getByRole('combobox', { name: '区服', exact: true })
  await expect(choice).toHaveValue('长安城')
  await expect(item.locator('datalist')).toHaveCount(0)
  await item.getByLabel('物品名称').fill('定魂珠')
  await item.getByRole('combobox', { name: '分类', exact: true }).selectOption('其他')
  await item.getByLabel('物品名称').fill('金刚石')
  await expect(item.getByRole('combobox', { name: '分类', exact: true })).toHaveValue('其他')
  await choice.selectOption('紫禁城')
  const custom = item.getByRole('button', { name: '添加区服' })
  await custom.press('Enter')
  const field = item.getByRole('textbox', { name: '区服', exact: true })
  await expect(field).toBeFocused()
  await field.fill(' 测试新区 ')
  await item.getByRole('button', { name: '选择已有项' }).press('Enter')
  await expect(choice).toBeFocused()
  await expect(choice).toHaveValue('紫禁城')
  await custom.click()
  await expect(field).toHaveValue(' 测试新区 ')
  await item.getByRole('button', { name: '保存记录' }).click()
  await expect(filter).toHaveValue('测试新区')
  await expect(region.getByRole('article', { name: '金刚石' })).toBeVisible()
  expect(items[0]).toMatchObject({ name: '金刚石', category: '其他', server: '测试新区' })
  await addServer.click()
  await expect(modal.getByRole('button', { name: /移除区服/ })).toHaveCount(1)
  await modal.getByRole('button', { name: '移除区服「长安城」' }).click()
  await page.keyboard.press('Escape')
  await expect(filter.locator('option')).toHaveCount(3)
  await open()
  await expect(filter).toHaveValue('测试新区')
  await expect(filter.locator('option')).toHaveCount(3)
  expect(items).toHaveLength(2)
})
