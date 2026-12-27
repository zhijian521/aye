import { expect, test, type Page } from '@playwright/test'
import { minimumViewport, compactViewport, standardViewport } from './fixtures/desktop-viewport'
import type { AccountEntry, AccountSources } from '../../app/src/contracts/economy'
import type { EarningsEntry, PointCardMonth } from '../../app/src/contracts/earnings'
import { today } from '../../app/src/features/fantasy-assistant/earnings/earnings-ledger'
import { trendScale } from '../../app/src/features/fantasy-assistant/overview/trend-scale'
import {
    overviewAccounts,
    overviewCoins,
    overviewLedger,
    overviewRange,
    trainingTotals,
} from '../../app/src/features/fantasy-assistant/overview/overview'

test(
    'overview rounds signed coin totals only after summation and keeps large integers exact',
    { tag: '@logic' },
    () => {
        expect(overviewCoins(9_999)).toBe('9,999 币')
        expect(overviewCoins(12_345)).toBe('1 万')
        expect(overviewCoins(-15_000)).toBe('−2 万')
        expect(overviewCoins(123_456_789n)).toBe('12,346 万')
        expect(overviewCoins(90_071_992_547_414_999n)).toBe('9,007,199,254,741 万')
        const sums = overviewAccounts(
            [14_999, 14_999].map((amount, i) => ({
                ...sale,
                id: String(i),
                currency: 'coin',
                amount,
                fee: 0,
            })),
            overviewRange('week', day()),
        )
        expect(overviewCoins(sums.coin.income)).toBe('3 万')
    },
)

test('team totals keep the two training groups separate and distinguish zero from missing', { tag: '@logic' }, () => {
    expect(trainingTotals([])).toEqual({ training: null, petTraining: null })
    expect(
        trainingTotals([
            { group: 'training', name: '攻击修炼', value: 0 },
            { group: 'attributes', name: '力量', value: 130 },
        ]),
    ).toEqual({ training: 0, petTraining: null })
    expect(
        trainingTotals([
            { group: 'training', name: '攻击修炼', value: 12 },
            { group: 'training', name: '防御修炼', value: 7 },
            { group: 'pet-training', name: '攻击控制力', value: 11 },
            { group: 'pet-training', name: '防御控制力', value: 0 },
            { group: 'school-skills', name: '为官之道', value: 119 },
        ]),
    ).toEqual({ training: 19, petTraining: 11 })
})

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

const now = new Date(2026, 11, 27, 12).getTime()
const day = (offset = 0) => today(offset, now)
const entry = (offset: number, amount: number): EarningsEntry => ({
    id: String(offset) + '-' + amount,
    occurredOn: day(offset),
    amountCoins: Math.abs(amount) * 10000,
    direction: amount < 0 ? 'expense' : 'income',
    note: '',
})
const quick = (offset: number, amount: number) => ({
    ...entry(offset, amount),
    quick: { name: '宝石', quantity: 1, unitCoins: Math.abs(amount) * 10000 },
})
const session = (offset: number, hours: number, roleId = 'r') => ({
    id: 's' + offset,
    roleId,
    occurredOn: day(offset),
    startedAt: null,
    seconds: hours * 3600,
    unitCoins: 10000,
    costCoins: hours * 60000,
})
const links = [{ roleId: 'r', characterId: 'r' }]
const cards: PointCardMonth = { roles: [{ id: 'r', name: '少侠' }], unitCoins: 10000, sessions: [] }
const sale: AccountEntry = {
    id: 'a',
    name: '飞龙在天',
    category: '装备交易',
    characterId: 'r',
    day: day(),
    currency: 'cny',
    direction: 'income',
    amount: 122500,
    fee: 5000,
    channel: '藏宝阁',
    note: '',
}

test(
    'overview uses local calendar weeks, leap months and all history, including a single day',
    { tag: '@logic' },
    () => {
        expect(overviewRange('week', '2024-03-03').from).toBe('2024-02-26')
        expect(overviewRange('week', '2025-01-01').from).toBe('2024-12-30')
        expect(overviewRange('month', '2024-03-03').from).toBe('2024-03-01')
        const range = overviewRange('week', '2024-02-26')
        const empty = overviewLedger({ entries: [], cards, links }, range, now)
        expect(empty.trend.days).toHaveLength(1)
        expect(empty.trend.empty).toBe(true)
        const inputs = { entries: [quick(-4, 13), quick(0, -15), entry(1, 50), entry(-7, 10)], cards, links }
        const week = overviewLedger(inputs, overviewRange('week', day()), now)
        expect(week.trend.totals).toMatchObject({ quick: -20000n, net: -20000n })
        expect(week.trend.days[2]).toMatchObject({ day: day(-4), net: 130000n })
        const all = overviewRange('all', day())
        const recent = overviewLedger({ ...inputs, entries: [...inputs.entries, entry(-55, 10)] }, all, now)
        expect(recent.trend.days.map((d) => d.day)).toEqual(['2026-11', '2026-12'])
        expect(recent.trend.totals.net).toBe(180000n)
        const long = overviewLedger({ ...inputs, entries: [...inputs.entries, entry(-12000, 10)] }, all, now)
        expect(long.trend.days.length).toBeLessThanOrEqual(24)
        expect(long.trend.days.reduce((n, d) => n + d.net, 0n)).toBe(180000n)
    },
)

test(
    'online time splits at local midnight, counts active sessions once and skips paused costs',
    { tag: '@logic' },
    () => {
        const crossing = { ...session(-7, 2), startedAt: new Date(2026, 11, 20, 23, 30).getTime() }
        const active = { ...session(0, 1), startedAt: now - 3600000, seconds: null, costCoins: null }
        const inputs: AccountSources = {
            entries: [],
            cards: { ...cards, sessions: [crossing, active, active, { ...session(-1, 2), unbilled: true }] },
            links,
        }
        const week = overviewLedger(inputs, overviewRange('week', day()), now)
        expect(week.trend.totals.seconds).toBe(16200)
        expect(week).toMatchObject({ billedSeconds: 9000, cost: 150000n, playDays: 3 })
        expect(week.online.has('r')).toBe(true)
        expect(week.durations.get('r')).toBe(16200)
        expect(overviewLedger(inputs, overviewRange('month', day()), now).cost).toBe(180000n)
    },
)

test('overview keeps currencies separate and excludes voids, future rows and projections', { tag: '@logic' }, () => {
    const { recent, coin, cny } = overviewAccounts(
        [
            sale,
            { ...sale, voided: true },
            { ...sale, source: 'ledger' },
            { ...sale, source: 'card' },
            { ...sale, day: day(1) },
            { ...sale, day: day(-7) },
        ],
        overviewRange('week', day()),
    )
    expect(recent).toEqual([sale])
    expect(cny).toMatchObject({ income: 117500n, fee: 5000n })
    expect(coin).toEqual({ income: 0n, expense: 0n, fee: 0n })
})

const sources: AccountSources = {
    entries: [126, 242, 154, 314, 210, 372, 268]
        .flatMap((n, i) => {
            const price = [79, 125, 98, 182, 135, 240, 159][i]
            return [entry(i - 6, n - price), quick(i - 6, price)]
        })
        .concat(entry(-12, 120), entry(-52, 260)),
    cards: {
        ...cards,
        sessions: [
            ...[3, 6, 4, 5, 8, 6, 4].map((n, i) => session(i - 6, n, 'r' + (i % 5))),
            { ...session(0, 1), id: 'live', roleId: 'r0', startedAt: now - 3600000, seconds: null, costCoins: null },
            session(-12, 1, 'r0'),
        ],
    },
    links: Array.from({ length: 5 }, (_, i) => ({ roleId: 'r' + i, characterId: i ? 'p' + i : 'r' })),
}
const expense = {
    ...sale,
    characterId: undefined,
    fee: 0,
    direction: 'expense' as const,
    currency: 'coin' as const,
    channel: '游戏内',
}
const trades: AccountEntry[] = [
    { ...sale, amount: sale.amount + 6 },
    { ...expense, id: 'b', name: '小青', category: '召唤兽交易', amount: 3897902 },
    { ...expense, id: 'c', day: day(-1), name: '人物法术修炼', category: '养成投入', amount: 500000 },
    { ...expense, id: 'd', day: day(-2), name: '持国巡守', category: '召唤兽交易', amount: 900000 },
    {
        ...sale,
        id: 'e',
        day: day(-3),
        name: '120级珍珠',
        category: '游戏产出',
        currency: 'coin',
        amount: 170000,
        fee: 0,
    },
    { ...expense, id: 'f', day: day(-5), name: '飞龙在天', characterId: 'other', currency: 'cny', amount: 42000 },
    { ...sale, id: 'g', day: day(-12), amount: 1700, fee: 0 },
    { ...sale, id: 'h', day: day(-52), amount: 3200, fee: 0 },
]
const profiles = ['少侠', '云中月', '半盏清风', '花间辞', '山海客'].map((name, i) => ({
    savedAt: new Date(now).toISOString(),
    draft: {
        id: i ? 'p' + i : 'r',
        level: [109, 129, 109, 175, 159][i],
        name,
        school: ['大唐官府', '龙宫', '五庄观', '普陀山', '狮驼岭'][i],
        server: '紫禁城',
        metrics: [
            { group: 'training', name: '攻击修炼', value: 17 + i },
            { group: 'training', name: '防御修炼', value: 15 + i },
            { group: 'training', name: '抗法修炼', value: 16 + i },
            { group: 'pet-training', name: '攻击控制力', value: 12 + i },
            { group: 'pet-training', name: '法术控制力', value: 10 + i },
            { group: 'attributes', name: '气血', value: 4200 },
        ],
        equipment: i ? [] : [{ slot: 'weapon', name: '飞龙在天', details: '特技：水清诀' }],
        pets: i
            ? []
            : [
                  { name: '小青', details: '成长：1.250', portrait: 'pet-2001', skills: ['夜战'] },
                  { name: '持国巡守', details: '成长：1.234' },
                  { name: '持国巡守' },
              ],
    },
}))
const goals = [
    '武器锻造',
    '攒够一亿',
    '强身术',
    '灵饰精炼',
    '师门技能',
    '攻修满级',
    '更换腰带',
    '法宝修炼',
    '牧场积分',
    '召唤兽修炼',
    '锻造之路',
    '防御修炼',
].map((name, i) => ({
    draft: {
        kind: 'manual',
        category: i % 3 === 0 ? 'gear' : 'money',
        id: 'goal' + i,
        name,
        targetHundredths: 10000,
        memberIds: [],
        unit: '级',
    },
    progressHundredths: [72, 48, 86, 34, 65, 100, 12, 56, 91, 0, 1, 99][i] * 100,
    adjustments: [{ id: 'adj', occurredOn: day(i === 0 ? -12 : -2) }],
}))

async function openOverview(page: Page) {
    const state = {
        failGoals: false,
        failLedger: false,
        failAccounts: false,
        empty: false,
        reads: [] as string[],
        pause: undefined as Promise<void> | undefined,
    }
    await page.clock.setFixedTime(new Date(now))
    await page.exposeFunction(
        'overviewTestInvoke',
        async (command: string, payload?: { period?: string; from?: string }) => {
            if (command === 'list_account_sources') {
                state.reads.push(payload!.from!)
                if (payload?.from === '0001-01-01') await state.pause
                if (state.failLedger) throw new Error('offline')
                return state.empty ? { entries: [], cards, links } : sources
            }
            if (command === 'list_account_entries') {
                if (state.failAccounts) throw new Error('offline')
                return state.empty ? [] : trades.filter((t) => payload?.period === 'all' || t.day.startsWith('2026-12'))
            }
            if (command === 'list_point_cards') return cards
            if (command === 'list_characters') return state.empty ? [] : profiles
            if (command === 'list_goals') {
                if (state.failGoals) throw new Error('goals unavailable')
                return state.empty ? [] : goals
            }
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

    await entry.press('ArrowRight')
    await page
        .getByRole('navigation', { name: '梦幻助手二级导航' })
        .getByRole('button', { name: '总览' })
        .press('Enter')
    const view = page.getByRole('region', { name: '总览', exact: true })
    const amounts = view.locator('.overview-summary .amount')
    await expect(amounts).toHaveText(['951 万', '¥755.06', '37:00', '222 点'])
    return { state, view, amounts }
}

test('overview shares the period across stats, goal rings, team, trend and transaction cards', async ({
    page,
}, info) => {
    const { state, view, amounts } = await openOverview(page)
    const period = view.getByRole('radiogroup', { name: '统计周期' })
    const week = period.getByRole('radio', { name: '本周' })
    const month = period.getByRole('radio', { name: '本月' })
    const all = period.getByRole('radio', { name: '全部' })
    await expect(week).toBeChecked()
    await expect(view.locator('.page-heading time')).toHaveCount(0)
    await expect(view.getByRole('region', { name: '综合收支' })).toHaveCount(0)
    await expect(view.locator('.flows')).toHaveText(['+1,703 万−752 万', '+¥1,175.06−¥420.00'])
    const chart = view.getByRole('region', { name: '日常收益趋势' })
    const rings = view.getByRole('region', { name: '养成进度' }).locator('.targets')
    const team = view.getByRole('region', { name: '我的队伍' })
    await expect(rings.getByRole('progressbar')).toHaveCount(goals.length)
    await expect(rings.getByRole('button').first()).toHaveAccessibleName('攒够一亿')
    await expect(rings.getByRole('progressbar', { name: '武器锻造' })).toHaveAttribute('aria-valuenow', '72')
    const zero = rings.getByRole('progressbar', { name: '召唤兽修炼' })
    await expect(zero).toHaveText('0%')
    await expect(zero.locator('.ring-fill')).toHaveCount(0)
    const full = rings.getByRole('progressbar', { name: '攻修满级' })
    await expect(full).toHaveText('100%')
    const low = rings.getByRole('progressbar', { name: '更换腰带' })
    expect(await low.evaluate((el) => getComputedStyle(el, '::after').backgroundImage)).toContain('radial-gradient')
    expect(await full.evaluate((el) => getComputedStyle(el, '::after').content)).toBe('none')
    const paint = (el: Element) => {
        const style = getComputedStyle(el, '::before')
        return { gradient: style.backgroundImage, mask: style.maskImage }
    }
    const start = await low.evaluate(paint)
    const complete = await full.evaluate(paint)
    expect(start.gradient).toContain('conic-gradient')
    expect(start.gradient).toBe(complete.gradient)
    expect(start.mask).not.toBe(complete.mask)
    expect((await zero.evaluate(paint)).gradient).toBe('none')
    const leader = team.getByRole('button', { name: '少侠' })
    await expect(leader.locator('.identity small')).toHaveText('大唐官府 · 109 级')
    await expect(leader.locator(':scope > span:not(.identity)')).toHaveText(['48', '22', '10:00'])
    await expect(leader).toHaveAccessibleDescription(/总修炼 48 · 总宠修 22 · 在线/)
    await expect(team.locator('header')).toContainText('总修炼总宠修')
    await expect(chart.locator('.plot path')).toHaveCount(3)
    await expect(chart.locator('.plot button')).toHaveCount(7)
    const legend = chart.locator('.legend strong')
    const first = chart.getByRole('button', { name: /2026-12-21 · 日常净额/ })
    await first.press('ArrowRight')
    await page.keyboard.press('Enter')
    await expect(legend).toHaveText(['242 万', '125 万', '06:00'])
    await page.keyboard.press('Escape')
    await expect(legend).toHaveText(['1,686 万', '1,018 万', '37:00'])
    await view.getByRole('heading', { name: '总览' }).click()
    await page.mouse.move(1, 1)
    await page.evaluate(() => document.fonts.ready)
    await full.scrollIntoViewIfNeeded()
    await rings.screenshot({ path: info.outputPath('overview-ends.png') })
    await rings.evaluate((el) => (el.scrollTop = 0))
    await page.evaluate(() => Object.assign(document.documentElement.dataset, { ayeTheme: 'bamboo', ayeMode: 'light' }))
    for (const size of [minimumViewport, compactViewport, standardViewport, { width: 1536, height: 960 }]) {
        await page.setViewportSize(size)
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        await page.screenshot({ path: info.outputPath('overview-' + size.width + '.png') })
        expect(
            await period.evaluate((el) =>
                Math.abs(el.getBoundingClientRect().right - el.closest('header')!.getBoundingClientRect().right),
            ),
        ).toBeLessThan(1)
        expect(
            await team
                .locator('.identity small')
                .evaluateAll((nodes) => nodes.every((el) => el.clientWidth >= el.scrollWidth)),
        ).toBe(true)
        expect(await view.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
        if (size === minimumViewport) await expect(view.locator('.overview-summary')).toHaveCSS('height', '68px')
        for (const selector of ['.transactions', '.members']) {
            expect(
                await view.locator(selector).evaluate((el) => el.scrollHeight - el.clientHeight),
                selector + ' at ' + size.width,
            ).toBeLessThanOrEqual(1)
        }
        expect(await rings.evaluate((el) => getComputedStyle(el, '::-webkit-scrollbar').width)).toBe('6px')
        expect(
            await rings.evaluate((el) => el.scrollHeight > el.clientHeight && el.scrollWidth <= el.clientWidth),
        ).toBe(true)
    }
    const before = await chart.boundingBox()
    await week.press('ArrowRight')
    await expect(month).toBeChecked()
    await expect(month).toBeFocused()
    await expect(amounts).toHaveText(['1,065 万', '¥772.06', '38:00', '228 点'])
    await expect(chart.locator('.plot button')).toHaveCount(27)
    await expect(rings.getByRole('button').first()).toHaveAccessibleName('武器锻造')
    await expect(team.getByRole('button', { name: '少侠' })).toContainText('11:00')
    expect(await chart.boundingBox()).toEqual(before)
    await page.evaluate(() => Object.assign(document.documentElement.dataset, { ayeTheme: 'cocoa', ayeMode: 'dark' }))
    await page.screenshot({ path: info.outputPath('overview-month.png') })
    await month.press('ArrowRight')
    await expect(all).toBeChecked()
    await expect(amounts).toHaveText(['1,325 万', '¥804.06', '38:00', '228 点'])
    await expect(chart.locator('.plot button')).toHaveCount(2)
    await all.press('ArrowRight')
    await expect(week).toBeChecked()
    await expect(amounts.first()).toHaveText('951 万')
    expect(state.reads).toEqual(['2026-12-01', '0001-01-01'])
    const tiles = view.getByRole('region', { name: '近期交易与投入' }).locator('.transactions button')
    await expect(tiles).toHaveCount(6)
    await expect(tiles.first()).toContainText('卖出+¥1,175.06')
    await expect(tiles.nth(1)).toContainText('买入−390 万')
    await expect(tiles.first().locator('img')).toHaveAttribute('src', /game\/icons/)
    await expect(tiles.nth(1).locator('img')).toHaveAttribute('src', /pet-portrait/)
    await expect(tiles.nth(2)).toContainText('投入')
    const tip = view.getByRole('tooltip')
    await tiles.first().locator('img').hover()
    await expect(tip).toContainText('水清诀')
    await page.mouse.move(1, 1)
    await expect(tip).toHaveCount(0)
    await tiles.first().focus()
    await page.keyboard.press('Tab')
    await expect(tip).toContainText('夜战')
    await expect(tip).toContainText('3,897,902 币')
    await expect(tip).toContainText('1.250')
    await page.screenshot({ path: info.outputPath('overview-pet.png') })
    await page.keyboard.press('Escape')
    await expect(tip).toHaveCount(0)
    for (const i of [3, 5]) {
        await tiles.nth(i).focus()
        await expect(tip).toContainText(trades[i].name)
        await expect(tip.locator('.history-asset')).toHaveCount(0)
        await page.keyboard.press('Escape')
    }
    await tiles.first().press('Enter')
    await expect(
        page.getByRole('region', { name: '综合收支', exact: true }).getByRole('heading', { name: '综合收支' }),
    ).toBeVisible()
})

test('overview isolates source failures, retries and ignores stale all-history results', async ({ page }) => {
    const { state, view, amounts } = await openOverview(page)
    const refresh = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    let release!: () => void
    state.pause = new Promise((resolve) => {
        release = resolve
    })
    await view.getByRole('radio', { name: '全部' }).click()
    await expect.poll(() => state.reads.at(-1)).toBe('0001-01-01')
    await view.getByRole('radio', { name: '本周' }).click()
    await expect(amounts.first()).toHaveText('951 万')
    state.failGoals = state.failLedger = true
    release()
    await refresh()
    await expect(view.getByText('无法读取角色或目标进度。')).toBeVisible()
    await expect(amounts).toHaveText(['—', '¥755.06', '—', '—'])
    await expect(view.getByRole('button', { name: '少侠' })).toBeVisible()
    state.failGoals = state.failLedger = false
    await view.getByRole('region', { name: '日常收益趋势' }).getByRole('button', { name: '重试' }).click()
    await expect(amounts.first()).toHaveText('951 万')
    state.failAccounts = true
    await refresh()
    await expect(amounts).toHaveText(['—', '—', '37:00', '222 点'])
    state.failAccounts = false
    state.empty = true
    await refresh()
    await expect(view.getByText('本期暂无日常记录')).toBeVisible()
    await expect(view.getByText(/暂无交易与投入/)).toBeVisible()
    await expect(view.getByText(/暂无养成目标/)).toBeVisible()
    await expect(amounts).toHaveText(['0 币', '¥0.00', '00:00', '0 点'])
    state.empty = false
    await page.clock.setFixedTime(new Date(2026, 11, 21, 12))
    await refresh()
    await expect(view.locator('.plot rect')).toHaveCount(3)
    await expect(view.locator('.page-heading time')).toHaveCount(0)
    await expect(view.locator('.legend strong')).toHaveText(['126 万', '79 万', '03:00'])
    await expect(view.getByText(/暂无交易与投入/)).toBeVisible()
    await view.getByRole('button', { name: '攒够一亿' }).click()
    await expect(page.getByRole('dialog')).toContainText('攒够一亿')
})
