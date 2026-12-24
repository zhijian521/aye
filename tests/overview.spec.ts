import { expect, test } from '@playwright/test'
import { minimumViewport } from './fixtures/desktop-viewport'

import type { EarningsEntry, PointCardMonth } from '../src/contracts/earnings'
import { today } from '../src/features/fantasy-assistant/earnings/earnings-ledger'
import { trendScale } from '../src/features/fantasy-assistant/overview/trend-scale'
import { buildRecentWeek, recentOverviewRanges } from '../src/features/fantasy-assistant/overview/overview'

const entries: EarningsEntry[] = [
    { id: 'a', occurredOn: '2024-02-01', direction: 'income', amountCoins: 1200, note: '' },
    { id: 'b', occurredOn: '2024-02-24', direction: 'expense', amountCoins: 1500, note: '' },
    { id: 'c', occurredOn: '2024-03-01', direction: 'income', amountCoins: 1300, note: '' },
]
const cards: PointCardMonth = {
    roles: [{ id: 'r', name: '少侠' }],
    unitCoins: 50,
    sessions: [
        {
            id: 's1',
            roleId: 'r',
            occurredOn: '2024-02-01',
            startedAt: null,
            seconds: 3600,
            unitCoins: 50,
            costCoins: 300,
        },
        {
            id: 's2',
            roleId: 'r',
            occurredOn: '2024-01-01',
            startedAt: null,
            seconds: 3600,
            unitCoins: 50,
            costCoins: 300,
        },
        {
            id: 's3',
            roleId: 'r',
            occurredOn: '2024-03-01',
            startedAt: 86400,
            seconds: null,
            unitCoins: 50,
            costCoins: null,
        },
    ],
}

test('trend axes keep zero and integer marks even for mixed, empty and fractional series', { tag: '@logic' }, () => {
    for (const values of [[0], [0.01, 2.4], [-12345, 500], [1, -1], [-1, -3], [1.7e9, -1]]) {
        const axis = trendScale(values)
        expect(axis.ticks).toContain(0)
        expect(axis.ticks.every(Number.isInteger)).toBe(true)
        expect(new Set(axis.ticks).size).toBe(5)
        for (const value of values) {
            expect(axis.y(value)).toBeGreaterThanOrEqual(0)
            expect(axis.y(value)).toBeLessThanOrEqual(100)
        }
    }
})

test(
    'recent statistics use seven calendar days and clamp the previous month without duplicating sessions',
    { tag: '@logic' },
    () => {
        const march = recentOverviewRanges('2024-03-03')
        expect(march.dates).toEqual([
            '2024-02-26',
            '2024-02-27',
            '2024-02-28',
            '2024-02-29',
            '2024-03-01',
            '2024-03-02',
            '2024-03-03',
        ])
        expect(recentOverviewRanges('2024-03-31').monthFrom).toBe('2024-02-29')
        const quick = { ...entries[2], quick: { name: '合成物品', quantity: 1, unitCoins: 1300 } }
        const finished = { ...cards, sessions: [{ ...cards.sessions[0], occurredOn: '2024-02-29' }, cards.sessions[2]] }
        const result = buildRecentWeek([...entries, quick], [finished, finished], march.dates)
        expect(result.days[4]).toMatchObject({ day: '2024-03-01', net: 2600n, quick: 1300n, count: 2 })
        expect(result.totals).toMatchObject({ quick: 1300n, seconds: 3600 })
        const purchase = {
            ...entries[1],
            occurredOn: '2024-02-29',
            quick: { name: '宝石', quantity: 1, unitCoins: 1500 },
        }
        const withExpense = buildRecentWeek([...entries, quick, purchase], [], march.dates)
        expect(withExpense.totals).toMatchObject({ quickCount: 2, quick: -200n, net: 1100n })
        expect(withExpense.days[3]).toMatchObject({ day: purchase.occurredOn, quick: -1500n, net: -1500n })
    },
)

test('overview combines three trends and previews only uniquely matched character assets', async ({ page }) => {
    let failGoals = false
    let linked = false
    const monthReads = new Map<string, number>()
    const recent: EarningsEntry[] = []
    await page.exposeFunction(
        'overviewTestInvoke',
        (command: string, payload?: { month?: string; period?: string }) => {
            if (payload?.month) {
                const key = `${command}/${payload.month}`
                monthReads.set(key, (monthReads.get(key) ?? 0) + 1)
            }
            if (command === 'list_earnings_month')
                return [...entries, ...recent].filter(({ occurredOn }) => occurredOn.startsWith(payload?.month ?? ''))
            if (command === 'list_point_cards')
                return linked ? { ...cards, roleLinks: [{ roleId: 'r', characterId: 'r' }] } : cards
            if (command === 'list_account_entries' && payload?.month === today().slice(0, 7))
                return [
                    {
                        id: 'a',
                        name: '飞龙在天',
                        category: '装备交易',
                        characterId: 'r',
                        day: today(),
                        currency: 'cny',
                        direction: 'income',
                        amount: 1005,
                        fee: 50,
                    },
                    {
                        id: 'b',
                        name: '小青',
                        category: '召唤兽交易',
                        day: today(),
                        currency: 'coin',
                        direction: 'expense',
                        amount: 390,
                        fee: 0,
                    },
                    {
                        id: 'c',
                        name: '重名',
                        category: '召唤兽交易',
                        day: today(),
                        currency: 'coin',
                        direction: 'expense',
                        amount: 50,
                        fee: 0,
                    },
                    {
                        id: 'd',
                        name: '飞龙在天',
                        category: '装备交易',
                        characterId: 'other',
                        day: today(),
                        currency: 'coin',
                        direction: 'expense',
                        amount: 90,
                        fee: 0,
                    },
                    ...(payload.period === 'threeMonths'
                        ? [
                              {
                                  id: 'e',
                                  name: '上月收入',
                                  day: today(-new Date().getDate()),
                                  currency: 'coin',
                                  direction: 'income',
                                  amount: 700,
                                  fee: 0,
                              },
                              {
                                  id: 'f',
                                  name: '上月支出',
                                  day: today(-new Date().getDate()),
                                  currency: 'cny',
                                  direction: 'expense',
                                  amount: 1200,
                                  fee: 0,
                              },
                          ]
                        : []),
                ]
            if (command === 'list_characters')
                return [
                    {
                        draft: {
                            id: 'r',
                            level: 100,
                            name: '少侠',
                            equipment: [{ slot: 'weapon', name: '飞龙在天', details: '特技：水清诀' }],
                            pets: [
                                { name: '小青', details: '成长：1.250', portrait: 'pet-2001', skills: ['夜战'] },
                                { name: '重名' },
                                { name: '重名' },
                            ],
                        },
                    },
                ]
            if (command === 'list_goals' && failGoals) throw new Error('goals unavailable')
            if (command === 'list_goals')
                return [{ draft: { kind: 'character', metric: null, memberIds: ['r'], target: 100 } }]
            return []
        },
    )
    await page.addInitScript(() => {
        const host = window as unknown as {
            overviewTestInvoke: (command: string, payload: unknown) => Promise<unknown>
        }
        Object.assign(window, {
            isTauri: true,
            __TAURI_INTERNALS__: {
                metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
                transformCallback: () => 1,
                invoke: (command: string, payload: unknown) => host.overviewTestInvoke(command, payload),
            },
            __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
        })
    })
    await page.setViewportSize(minimumViewport)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    const entry = page
        .getByRole('navigation', { name: '一级导航' })
        .getByRole('button', { name: '梦幻助手', exact: true })
    await entry.click()
    await page.getByRole('navigation', { name: '梦幻助手二级导航' }).getByRole('button', { name: '日常收益' }).click()
    const summary = page.getByRole('region', { name: '今日收益' })
    await expect(summary.getByText('0 件', { exact: true })).toBeVisible()
    await expect(summary.getByRole('button', { name: /在线时长/ })).toBeEnabled()
    const previousReads = new Map(monthReads)
    for (const direction of ['income', 'expense'] as const) {
        recent.push({
            id: direction,
            direction,
            occurredOn: today(direction === 'income' ? -1 : 0),
            amountCoins: 100,
            note: '',
            quick: { name: '宝石', quantity: 1, unitCoins: 100 },
        })
    }
    await entry.press('ArrowRight')
    await page
        .getByRole('navigation', { name: '梦幻助手二级导航' })
        .getByRole('button', { name: '总览' })
        .press('Enter')
    const view = page.getByRole('region', { name: '总览', exact: true })
    for (const region of ['近一周', '综合收支', '收益趋势', '我的队伍']) {
        await expect(view.getByRole('region', { name: region, exact: true })).toBeVisible()
    }
    const currentMonth = today().slice(0, 7)
    await expect(view.getByRole('region', { name: '快捷操作' })).toHaveCount(0)
    await expect(view.getByRole('button', { name: /配置入口|月度复盘|重新读取|七日明细/ })).toHaveCount(0)
    const period = view.getByRole('radiogroup', { name: '收支周期' })
    const accounts = view.getByRole('region', { name: '综合收支', exact: true })
    const oneMonth = period.getByRole('radio', { name: '一个月' })
    const threeMonths = period.getByRole('radio', { name: '三个月' })
    await expect(period.getByRole('radio')).toHaveCount(2)
    await expect(oneMonth).toBeChecked()
    await expect(accounts.getByText('人民币', { exact: true })).toBeVisible()
    await expect(accounts).not.toContainText('自动记账未开启')
    // 矮窗下山景按高度缩小，渐变不能越过原图左缘。
    const scenery = await view.locator('.overview-summary').evaluate((el) => {
        const style = getComputedStyle(el, '::before')
        return { width: parseFloat(style.width), height: parseFloat(style.height), mask: style.maskImage }
    })
    expect(scenery.width).toBeCloseTo(scenery.height * 4)
    expect(scenery.mask).toContain('linear-gradient')
    const nets = accounts.locator('.currency strong')
    await expect(nets).toHaveText(['-530 币', '¥9.55'])
    const before = await accounts.boundingBox()
    await oneMonth.press('ArrowRight')
    await expect(threeMonths).toBeChecked()
    await expect(threeMonths).toBeFocused()
    await expect(nets).toHaveText(['170 币', '−¥2.45'])
    await expect(accounts.locator('dd')).toHaveText(['700 币', '530 币', '¥9.55', '¥12.00'])
    expect(await accounts.boundingBox()).toEqual(before)
    await threeMonths.press('ArrowLeft')
    await expect(nets).toHaveText(['-530 币', '¥9.55'])
    for (const cmd of ['list_earnings_month', 'list_point_cards', 'list_account_entries']) {
        const key = `${cmd}/${currentMonth}`
        expect(monthReads.get(key)).toBe((previousReads.get(key) ?? 0) + 1)
    }
    const chart = view.getByRole('region', { name: '收益趋势', exact: true })
    await expect(chart.getByRole('radiogroup')).toHaveCount(0)
    await expect(chart.locator('.plot path')).toHaveCount(3)
    await expect(chart).not.toContainText('按已结束的计时统计')
    await expect(chart).not.toContainText('点卡预估')
    await expect(view.locator('.overview-summary')).toContainText('点卡预估')
    const legend = chart.locator('.legend')
    const plot = await chart.locator('.plot').boundingBox()
    const panel = await chart.boundingBox()
    const box = await legend.boundingBox()
    if (!plot || !panel || !box) throw new Error('Missing trend layout')
    expect(box.y).toBeGreaterThan(plot.y + plot.height)
    expect(box.x + box.width / 2).toBeCloseTo(panel.x + panel.width / 2, 0)
    await expect(chart.locator('.legend span')).toHaveText(['日常净额', '速记净额', '时长'])
    await expect(
        chart.getByRole('button', { name: today() + ' · 日常净额 -100 币 · 速记净额 -100 币 · 时长 00:00:00' }),
    ).toBeVisible()
    const yesterday = chart.getByRole('button', { name: today(-1) + ' · 日常净额 100 币' })
    await yesterday.press('Enter')
    await expect(yesterday).toHaveAttribute('aria-pressed', 'true')
    await expect(legend.locator('strong')).toHaveText(['100 币', '100 币', '00:00'])
    await page.keyboard.press('Escape')
    await expect(yesterday).toHaveAttribute('aria-pressed', 'false')
    await expect(legend.locator('strong')).toHaveText(['0 币', '0 币', '00:00'])
    await expect(view.getByRole('region', { name: '养成进度' })).not.toContainText('项目标达标')
    const viewAll = view.getByRole('region', { name: '近期收支' }).getByRole('button', { name: '查看全部' })
    await expect(viewAll).toHaveClass(/icon-button-sm/)
    await expect(viewAll).toHaveText('')
    const tiles = view.getByRole('region', { name: '近期收支' }).locator('.transactions button')
    await expect(tiles).toHaveCount(4)
    await expect(tiles.first()).toContainText('+¥9.55')
    await expect(tiles.first().locator('img')).toHaveAttribute('src', /game\/icons/)
    await expect(tiles.nth(1).locator('img')).toHaveAttribute('src', /pet-portrait/)
    for (const index of [2, 3]) await expect(tiles.nth(index).locator('img')).not.toHaveAttribute('src', /game\/icons/)
    const tip = view.getByRole('tooltip')
    await tiles.first().hover()
    await expect(tip).toContainText('水清诀')
    await page.mouse.move(1, 1)
    await expect(tip).toHaveCount(0)
    await tiles.first().focus()
    await page.keyboard.press('Tab')
    await expect(tip).toContainText('夜战')
    await expect(tip).toContainText('1.250')
    await page.keyboard.press('Escape')
    await expect(tip).toHaveCount(0)
    expect(await view.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    failGoals = true
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await expect(view.getByText('无法读取角色或目标进度。')).toBeVisible()
    await expect(view.getByRole('region', { name: '我的队伍' }).getByRole('button', { name: '少侠' })).toBeVisible()
    linked = true
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await expect(view.getByRole('region', { name: '我的队伍' }).getByText('在线', { exact: true })).toBeVisible()
    await viewAll.press('Enter')
    await expect(
        page.getByRole('region', { name: '综合收支', exact: true }).getByRole('heading', { name: '综合收支' }),
    ).toBeVisible()
})
