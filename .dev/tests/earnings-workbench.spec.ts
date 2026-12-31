import { expect, test } from '@playwright/test'
import { minimumViewport } from './fixtures/desktop-viewport'
import type { Page } from '@playwright/test'

import type {
    EarningsEntry,
    PointCardChange,
    PointCardRole,
    PointCardSession,
    QuickItem,
} from '../../app/src/contracts/earnings'

type Request = {
    replacement?: EarningsEntry
    month?: string
    day?: string
    entry?: EarningsEntry
    item?: QuickItem
    preset?: QuickItem
    change?: PointCardChange
    backup?: string
}

async function mockDesktop(page: Page, invoke: (cmd: string, args: Request) => unknown) {
    await page.exposeFunction('earningsDesktopInvoke', invoke)
    await page.addInitScript(() => {
        const host = window as unknown as { earningsDesktopInvoke: (cmd: string, args: Request) => unknown }
        Object.assign(window, {
            isTauri: true,
            __TAURI_INTERNALS__: {
                metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
                transformCallback: () => 1,
                invoke: (cmd: string, args: Request) => host.earningsDesktopInvoke(cmd, args),
            },
            __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
        })
    })
}

function earnings(page: Page) {
    return page.getByRole('region', { name: '日常收益', exact: true })
}

async function openEarnings(page: Page) {
    const entry = page
        .getByRole('navigation', { name: '一级导航' })
        .getByRole('button', { name: '梦幻助手', exact: true })
    await entry.click()
    if ((await entry.getAttribute('aria-expanded')) === 'true') {
        await page
            .getByRole('navigation', { name: '梦幻助手二级导航' })
            .getByRole('button', { name: '日常收益' })
            .click()
    }
    await expect(earnings(page).getByRole('heading', { name: '日常收益', exact: true })).toBeVisible()
}

test('the browser build does not expose ledger writes or restore controls', async ({ page }) => {
    await page.goto('/')
    await openEarnings(page)
    await expect(earnings(page).getByText('请在 Aye 桌面应用中记账')).toBeVisible()
    await expect(earnings(page).getByRole('button', { name: '保存记录' })).toHaveCount(0)
    await expect(earnings(page).locator('input[type=file]')).toHaveCount(0)
})

test('desktop ledger flow supports narrow keyboard navigation, month filtering and signed amounts without totals', async ({
    page,
}) => {
    const data: EarningsEntry[] = []
    await mockDesktop(page, (cmd, args) => {
        if (cmd === 'list_quick_items' || cmd === 'list_quick_entries_for_day') return []
        if (cmd === 'list_point_cards') return { roles: [], sessions: [], unitCoins: 15000 }
        if (cmd === 'list_earnings_month') return data.filter((row) => row.occurredOn.slice(0, 7) === args.month)
        if (cmd === 'save_earnings_entry' && args.entry) data.push(args.entry)
        return cmd === 'plugin:event|listen' ? 1 : false
    })
    await page.setViewportSize(minimumViewport)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    const entry = page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '梦幻助手' })
    await entry.focus()
    await page.keyboard.press('Enter')
    await page
        .getByRole('navigation', { name: '梦幻助手二级导航' })
        .getByRole('button', { name: '日常收益' })
        .press('Enter')
    const ledger = earnings(page)
    await expect(ledger).toBeFocused()
    const manual = ledger.getByRole('button', { name: '手工记账', exact: true })
    await manual.focus()
    await page.keyboard.press('Enter')
    await expect(ledger.getByLabel('名称', { exact: true })).toBeFocused()
    const form = ledger.getByRole('dialog', { name: '手工记账' })
    await expect(form.locator('form label')).toHaveText(['名称', '金额（梦幻币）', '账目日期'])
    await form.getByRole('button', { name: '增加 1 万' }).click()
    await expect(form.getByLabel('金额（梦幻币）')).toHaveValue('1')
    await ledger.getByLabel('账目日期', { exact: true }).fill('2024-02-29')
    await ledger.getByLabel('金额（梦幻币）').fill('0.00001')
    await ledger.getByRole('button', { name: '保存记录' }).click()
    await expect(ledger.getByRole('alert')).toHaveText('金额以万为单位，须大于 0，最多四位小数。')
    expect(data).toHaveLength(0)

    await ledger.getByLabel('金额（梦幻币）').fill('1')
    await form.getByLabel('名称', { exact: true }).fill('合成收益')
    await form.getByLabel('名称', { exact: true }).press('Enter')
    await expect(ledger.getByText('已保存到本机。')).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(data[0]).toMatchObject({ direction: 'income', amountCoins: 10000, note: '合成收益' })
    data.push({ id: 'legacy', occurredOn: '2024-02-29', amountCoins: 23000, direction: 'expense', note: '' })
    await ledger.getByRole('button', { name: '历史流水' }).click()
    const history = page.getByRole('dialog', { name: '收益流水' })
    await expect(history.getByRole('list', { name: '本月流水' })).toContainText('合成收益')
    await expect(history.getByRole('list', { name: '本月流水' })).toContainText('−23,000 币')
    await expect(ledger.getByText('本月净额')).toHaveCount(0)
    await expect(page.getByRole('dialog', { name: '收益流水' }).getByRole('listitem')).toHaveCount(2)
    expect(await ledger.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    await expect(ledger.getByLabel('账目月份', { exact: true })).toHaveValue('2024-02')
    await ledger.getByLabel('账目月份', { exact: true }).fill('2024-03')
    await expect(ledger.getByText('这个月还没有记录。')).toBeVisible()
    await expect(page.getByRole('dialog', { name: '收益流水' }).getByRole('listitem')).toHaveCount(0)
    await ledger.getByLabel('账目月份', { exact: true }).fill('2024-02')
    await expect(page.getByRole('dialog', { name: '收益流水' }).getByRole('listitem')).toHaveCount(2)
})

test('a lost write response does not show success and retry reuses the original entry', async ({ page }) => {
    const attempts: EarningsEntry[] = []
    const written = new Map<string, EarningsEntry>()
    let rejectFirst = () => {}
    const first = new Promise<void>((resolve) => {
        rejectFirst = resolve
    })
    await mockDesktop(page, async (cmd, args) => {
        if (cmd === 'plugin:event|listen') return 1
        if (cmd === 'list_quick_items' || cmd === 'list_quick_entries_for_day') return []
        if (cmd === 'list_point_cards') return { roles: [], sessions: [], unitCoins: 15000 }
        if (cmd === 'list_earnings_month')
            return [...written.values()].filter((row) => row.occurredOn.slice(0, 7) === args.month)
        if (cmd !== 'save_earnings_entry' || !args.entry) return false
        const record = args.entry
        attempts.push(record)
        written.set(record.id, record)
        if (attempts.length === 1) {
            await first
            throw new Error('response lost after commit')
        }
    })
    await page.goto('/')
    await openEarnings(page)
    const ledger = earnings(page)
    await ledger.getByRole('button', { name: '手工记账', exact: true }).click()
    await ledger.getByLabel('账目日期', { exact: true }).fill('2024-02-29')
    await ledger.getByLabel('金额（梦幻币）').fill('0.01')
    const save = ledger.getByRole('button', { name: '保存记录' })
    await save.click()
    try {
        await expect(save).toHaveAttribute('aria-busy', 'true')
        await expect(ledger.getByText('已保存到本机。')).toHaveCount(0)
        await ledger.getByRole('dialog', { name: '手工记账' }).locator('form').dispatchEvent('submit')
    } finally {
        rejectFirst()
    }
    await expect(ledger.getByRole('alert')).toContainText('本次保存未确认')
    await expect(ledger.getByLabel('金额（梦幻币）')).toHaveValue('0.01')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+1')
    await expect(page.getByRole('region', { name: '首页', exact: true })).toBeVisible()
    await openEarnings(page)
    await expect(ledger.getByLabel('金额（梦幻币）')).toHaveValue('0.01')
    expect(attempts).toHaveLength(1)
    await ledger.getByRole('button', { name: '重试保存' }).click()
    await expect(ledger.getByText('已保存到本机。')).toBeVisible()
    await ledger.getByRole('button', { name: '历史流水' }).click()
    await expect(page.getByRole('dialog', { name: '收益流水' }).getByRole('listitem')).toHaveCount(1)
    expect(attempts).toEqual([attempts[0], attempts[0]])
})

test('the fixed and floating catalog drives an adjacent today ledger with role, quantity, and price snapshots', async ({
    page,
}) => {
    const items = new Map<string, QuickItem>()
    const written = new Map<string, EarningsEntry>()
    const attempts: EarningsEntry[] = []
    const ranges: string[] = []
    await mockDesktop(page, (cmd, { entry, item, preset, month, day }) => {
        if (cmd === 'list_point_cards')
            return {
                roles: [],
                profiles: [{ id: 'p1', roleId: 'auto_one', name: '归岚', server: '', revision: 1 }],
                sessions: [],
                unitCoins: 15000,
            }
        if (cmd === 'list_quick_items') return [...items.values()]
        if (cmd === 'list_quick_entries_for_day') {
            ranges.push('day')
            return [...written.values()].reverse().filter((row) => row.quick && row.occurredOn === day)
        }
        if (cmd === 'list_earnings_month') {
            ranges.push('month')
            return [...written.values()].reverse().filter((row) => row.occurredOn.slice(0, 7) === month)
        }
        if (cmd === 'save_quick_item' && item) items.set(item.id, item)
        if (cmd === 'save_earnings_entry' && entry) {
            if (preset && !written.has(entry.id)) items.set(preset.id, preset)
            written.set(entry.id, entry)
            attempts.push(entry)
            if (attempts.length === 2) throw new Error('response lost after commit')
        }
        return cmd === 'plugin:event|listen' ? 1 : false
    })
    await page.setViewportSize({ width: 1360, height: 1040 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await openEarnings(page)
    const ledger = earnings(page)
    const quick = ledger.getByRole('region', { name: '物品速记' })
    const todayPanel = ledger.getByRole('region', { name: '今日记录' })
    const receipts = todayPanel.getByRole('list', { name: '今日速记明细' })
    await expect(quick.getByRole('region', { name: '固定价' }).getByRole('listitem')).toHaveCount(40)
    await expect(quick.getByRole('region', { name: '浮动价' }).getByRole('listitem')).toHaveCount(25)
    const images = quick.locator('.earnings-item-grid img')
    await expect(images).toHaveCount(65)
    await expect
        .poll(() => images.evaluateAll((all) => all.every((image) => (image as HTMLImageElement).naturalWidth > 0)))
        .toBe(true)
    await expect(todayPanel.getByText('今天还没有速记')).toBeVisible()
    expect((await todayPanel.boundingBox())!.x).toBeGreaterThan((await quick.boundingBox())!.x)
    expect(Math.abs((await todayPanel.boundingBox())!.height - (await quick.boundingBox())!.height)).toBeLessThan(2)

    const roles = quick.getByRole('radiogroup', { name: '速记角色' })
    await expect(roles.getByRole('radio', { name: '不指定' })).toBeChecked()
    await roles.getByRole('radio', { name: '不指定' }).press('ArrowRight')
    await expect(roles.getByRole('radio', { name: '归岚' })).toBeChecked()
    await expect(quick.getByRole('searchbox')).toHaveCount(0)
    await expect(quick.getByRole('button', { name: /自定义物品|管理单价|增加数量|减少数量/ })).toHaveCount(0)
    const item = quick.getByRole('listitem').filter({ has: page.getByRole('button', { name: '金刚石', exact: true }) })
    const tile = item.getByRole('button', { name: '金刚石', exact: true })
    await expect(item.getByRole('button')).toHaveCount(1)
    await expect(tile.locator('.earnings-price-chip')).toBeHidden()
    expect((await item.boundingBox())!.height).toBeLessThanOrEqual(56)
    expect((await item.boundingBox())!.width).toBeLessThanOrEqual(60)
    await tile.hover()
    await expect(page.getByRole('tooltip')).toContainText('金刚石')
    await tile.click()
    const dialog = page.getByRole('dialog', { name: '金刚石' })
    await expect(dialog.getByLabel('单价', { exact: true })).toBeFocused()
    await expect(dialog.locator('form input')).toHaveCount(1)
    await expect(dialog.locator('form button[type=submit]')).toHaveText(['确认'])
    await expect(dialog.locator('.earnings-item-icon img')).toHaveCSS('object-fit', 'contain')
    const priceField = dialog.getByLabel('单价', { exact: true })
    await expect(priceField).toHaveCSS('min-block-size', '48px')
    await priceField.fill('0.0001')
    await dialog.getByRole('button', { name: '增加 1 万' }).click()
    await expect(priceField).toHaveValue('1.0001')
    await dialog.getByRole('button', { name: '减少 1 万' }).click()
    await expect(priceField).toHaveValue('0.0001')
    const fieldBox = (await priceField.boundingBox())!
    const confirmBox = (await dialog.getByRole('button', { name: '确认' }).boundingBox())!
    expect(confirmBox.y).toBeGreaterThan(fieldBox.y + fieldBox.height)
    expect(confirmBox.x).toBeGreaterThan(fieldBox.x + fieldBox.width / 2)
    expect(attempts).toHaveLength(0)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(tile).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(quick.getByRole('button', { name: '定魂珠', exact: true })).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(tile).toBeFocused()
    await expect(page.getByRole('tooltip')).toContainText('金刚石')
    await page.keyboard.press('Enter')
    await dialog.getByLabel('单价', { exact: true }).fill('1')
    await dialog.getByRole('button', { name: '确认', exact: true }).click()
    await expect(receipts.getByRole('button', { name: /金刚石.*×1.*归岚/ })).toBeVisible()
    expect(attempts[0].quick?.roleId).toBe('auto_one')

    await page.keyboard.press('Enter')
    await expect(quick.getByRole('alert')).toContainText('保存结果未确认')
    await quick.getByRole('button', { name: '重试速记保存' }).click()
    await expect(receipts.getByRole('listitem')).toHaveCount(1)
    await expect(receipts.getByRole('button', { name: /金刚石.*×2.*2 笔/ })).toBeVisible()
    expect(attempts[1]).toEqual(attempts[2])
    await tile.locator('.earnings-price-chip').click({ modifiers: ['Shift'] })
    await dialog.getByText('更新固定价', { exact: true }).click()
    await dialog.getByLabel('单价', { exact: true }).fill('1.2')
    await dialog.getByLabel('数量', { exact: true }).fill('3')
    await dialog.getByRole('button', { name: '记收入 +3.6 万', exact: true }).click()
    await expect(receipts.getByRole('button', { name: /金刚石.*×3.*归岚.*\+3.6 万/ })).toBeVisible()
    await expect(receipts.getByText('+2 万', { exact: true })).toHaveCount(1)

    await quick.getByRole('button', { name: '金币', exact: true }).click()
    const coinDialog = page.getByRole('dialog', { name: '金币' })
    await expect(coinDialog.locator('form input')).toHaveCount(1)
    await expect(coinDialog.locator('form button[type=submit]')).toHaveText(['确认'])
    await coinDialog.getByLabel('金额（梦幻币）').fill('0.2')
    await coinDialog.getByRole('button', { name: '确认', exact: true }).click()
    await expect(receipts).toContainText('金币')
    expect(items.size).toBe(1)
    await expect(receipts.getByRole('listitem').first()).toContainText('金币')
    await expect(ledger.getByText('5.8 万', { exact: true })).toBeVisible()

    await page.reload()
    await openEarnings(page)
    await expect(quick.getByRole('button', { name: '金刚石', exact: true })).toHaveText('1.2 万')
    await expect(receipts.getByRole('listitem')).toHaveCount(3)
    await expect(ledger.getByRole('region', { name: '今日收益' })).toContainText('5.8 万')
    expect(ranges).not.toContain('month')
    expect(ranges).toContain('day')
    await ledger.getByRole('button', { name: '历史流水' }).click()
    await expect(page.getByRole('dialog', { name: '收益流水' })).toContainText('3 件 × 12,000 币')
    await page.keyboard.press('Escape')
    await page.setViewportSize(minimumViewport)
    await ledger.locator('.earnings-view').evaluate((node) => {
        node.style.maxInlineSize = '580px'
    })
    expect((await todayPanel.boundingBox())!.y).toBeGreaterThan((await quick.boundingBox())!.y)
    expect(await ledger.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    await expect(ledger).toHaveCSS('scrollbar-width', 'none')
    expect(await ledger.evaluate((element) => (element as HTMLElement).offsetWidth - element.clientWidth)).toBe(0)
    await ledger.hover({ position: { x: 10, y: 10 } })
    await page.mouse.wheel(0, 240)
    await expect.poll(() => ledger.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
    await ledger.focus()
    await page.keyboard.press('Home')
    await expect.poll(() => ledger.evaluate((element) => element.scrollTop)).toBe(0)
    await page.keyboard.press('PageDown')
    await expect.poll(() => ledger.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
})

test('daily cards compare real ledger entries and split online time at the local month boundary', async ({ page }) => {
    await page.clock.setFixedTime(new Date(2025, 1, 1, 1))
    const session: PointCardSession = {
        id: 'overnight',
        roleId: 'one',
        occurredOn: '2025-01-31',
        startedAt: new Date(2025, 0, 31, 23, 30).getTime(),
        seconds: 3600,
        costCoins: 90000,
        unitCoins: 15000,
    }
    const entries: EarningsEntry[] = [
        { id: 'yesterday', occurredOn: '2025-01-31', direction: 'income', amountCoins: 100000, note: '旧月' },
        { id: 'today', occurredOn: '2025-02-01', direction: 'income', amountCoins: 130000, note: '今日收入' },
        { id: 'expense', occurredOn: '2025-02-01', direction: 'expense', amountCoins: 10000, note: '今日支出' },
    ]
    await mockDesktop(page, (command, { month }) => {
        if (command === 'list_point_cards')
            return {
                roles: [{ id: 'one', name: '归岚' }],
                unitCoins: 15000,
                sessions: month === '2025-02' || month === '2025-01' ? [session] : [],
            }
        if (command === 'list_quick_entries_for_day') return entries.slice(1)
        if (command === 'list_earnings_month')
            return entries.filter(({ occurredOn }) => occurredOn.startsWith(month ?? ''))
        if (command === 'list_quick_items' || command === 'list_quick_entries_for_day') return []
        return 1
    })
    await page.setViewportSize(minimumViewport)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await openEarnings(page)
    const ledger = earnings(page)
    const income = ledger.getByRole('region', { name: '今日收益' })
    await expect(income).toContainText('13 万')
    await expect(income).toContainText('00:30')
    await expect(income).toContainText('4.5 万')
    await ledger.getByRole('button', { name: '台账', exact: true }).click()
    const summary = page.getByRole('dialog', { name: '收益台账' }).locator('.report-summary')
    await expect(summary).toContainText('01:00')
    await expect(summary).toContainText('9 万')
    await page.keyboard.press('Escape')
    await ledger.getByRole('button', { name: '计时管理', exact: true }).click()
    await ledger.getByRole('region', { name: '角色记录' }).getByRole('button', { name: '记录', exact: true }).click()
    await page.getByRole('dialog', { name: '点卡记录' }).locator('input[type=month]').fill('2024-11')
    await page.keyboard.press('Escape')
    await expect(income).toContainText('4.5 万')
    await expect(income).toContainText('13 万')
    expect(await ledger.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    await ledger.locator('.fantasy-theme').evaluate((element: HTMLElement) => {
        element.style.setProperty('--zj-surface', '#234567')
        element.style.setProperty('--zj-panel-shadow', '0 4px 10px #123456')
    })
    for (const selector of ['.earnings-timing', '.earnings-quick', '.earnings-today']) {
        const panel = ledger.locator(selector)
        await expect(panel).toHaveClass(/is-raised/)
        await expect(panel).toHaveCSS('background-color', 'rgb(35, 69, 103)')
        await expect(panel).toHaveCSS('box-shadow', 'rgb(18, 52, 86) 0px 4px 10px 0px')
        await expect(panel).toHaveCSS('border-radius', '14px')
    }
})

test('starting and stopping a timer keeps the desk, other roles and keyboard focus stable during a slow write', async ({
    page,
}) => {
    await page.setViewportSize(minimumViewport)
    const roles = ['清风', '山月', '长安夜雨', '归岚', '临江仙'].map((name) => ({ id: name, name }))
    let release: () => void
    let writes = 0
    let running = false
    await mockDesktop(page, async (cmd, { change }) => {
        if (cmd === 'list_point_cards')
            return {
                roles,
                unitCoins: 15000,
                sessions: running
                    ? [
                          {
                              id: 'timer',
                              roleId: '清风',
                              startedAt: Date.now(),
                              seconds: null,
                              unitCoins: 15000,
                              costCoins: null,
                              occurredOn: new Date().toLocaleDateString('sv-SE'),
                          },
                      ]
                    : [],
            }
        if (cmd === 'change_point_cards' && change) {
            writes++
            await new Promise<void>((resolve) => {
                release = resolve
            })
            running = change.type === 'start'
        }
        return []
    })
    await page.goto('/')
    await openEarnings(page)
    const view = earnings(page)
    const timer = view.locator('.timer-chip').first()
    const next = view.locator('.timer-chip').nth(1)
    const layout = () =>
        view.locator('.earnings-desk, .timer-chip').evaluateAll((nodes) =>
            nodes.map((node) => {
                const { x, y, width, height } = node.getBoundingClientRect()
                return [x, y, width, height]
            }),
        )
    await expect(timer).toBeEnabled()
    await page.evaluate(() => document.fonts.ready)
    const before = await layout()
    for (const pressed of ['true', 'false']) {
        await timer.press('Enter')
        await expect(timer).toHaveAttribute('aria-disabled', 'true')
        await expect(timer).toBeFocused()
        await expect(next).toHaveCSS('opacity', '1')
        await expect(view.locator('.earnings-timing > .earnings-actions')).toHaveCount(0)
        expect(await layout()).toEqual(before)
        await page.keyboard.press('Enter')
        release!()
        await expect(timer).toHaveAttribute('aria-pressed', pressed)
        await expect(timer).toBeEnabled()
        await expect(timer).toBeFocused()
        expect(await layout()).toEqual(before)
    }
    expect(writes).toBe(2)
})

test('a local write failure releases the timer controls and refreshes the session before retry', async ({ page }) => {
    let running = true
    const changes: PointCardChange[] = []
    await mockDesktop(page, (cmd, { change }) => {
        if (cmd === 'list_point_cards')
            return {
                roles: [{ id: 'one', name: '归岚' }],
                unitCoins: 15000,
                sessions: running
                    ? [
                          {
                              id: 'old',
                              roleId: 'one',
                              occurredOn: '2026-12-21',
                              startedAt: Date.now(),
                              seconds: null,
                              unitCoins: 15000,
                              costCoins: null,
                          },
                      ]
                    : [],
            }
        if (cmd === 'change_point_cards' && change) {
            changes.push(change)
            if (changes.length === 1) throw 'storage-unavailable'
            running = change.type === 'start'
        }
        return []
    })
    await page.goto('/')
    await openEarnings(page)
    const timers = earnings(page).getByRole('region', { name: '角色记录' })
    const stop = timers.getByRole('button', { name: '归岚，下线' })
    await stop.click()
    await expect(timers.getByRole('alert')).toHaveText('无法写入本机账本，请稍后重试。')
    await expect(timers.getByRole('button', { name: '重试点卡保存' })).toHaveCount(0)
    await stop.click()
    await timers.getByRole('button', { name: '归岚，上线' }).click()
    await expect(stop).toBeEnabled()
    expect(changes.slice(0, 2)).toEqual([
        { type: 'stop', id: 'old' },
        { type: 'stop', id: 'old' },
    ])
    expect(changes[2]).toMatchObject({ type: 'start', roleId: 'one' })
})

test('point cards start independently per role and keep backfill separate from earnings', async ({ page }) => {
    const roles: PointCardRole[] = []
    const profiles = ['角色甲', '角色乙'].map((name, index) => ({
        id: `p${index}`,
        roleId: `auto_${index}`,
        name,
        revision: 1,
        server: '',
    }))
    const roleLinks: { roleId: string; characterId: string }[] = []
    const sessions = new Map<string, PointCardSession>()
    let price = 15000
    await mockDesktop(page, (cmd, { month, change }) => {
        if (cmd === 'list_earnings_month' || cmd === 'list_quick_items' || cmd === 'list_quick_entries_for_day')
            return []
        if (cmd === 'list_point_cards')
            return {
                roles,
                profiles,
                roleLinks,
                unitCoins: price,
                sessions: [...sessions.values()].filter(
                    (row) => row.seconds === null || row.occurredOn.slice(0, 7) === month,
                ),
            }
        if (cmd === 'change_point_cards' && change) {
            switch (change.type) {
                case 'set-price':
                    price = change.unitCoins
                    break
                case 'link-role':
                    throw new Error('Viewing the roster should not create links')
                case 'start':
                    sessions.set(change.id, {
                        id: change.id,
                        roleId: change.roleId,
                        occurredOn: change.occurredOn,
                        startedAt: Date.now() - 600000,
                        seconds: null,
                        unitCoins: price,
                        costCoins: null,
                    })
                    break
                case 'stop': {
                    const row = sessions.get(change.id)!
                    sessions.set(change.id, { ...row, seconds: 600, costCoins: row.unitCoins })
                    break
                }
                case 'backfill':
                    sessions.set(change.id, {
                        id: change.id,
                        roleId: change.roleId,
                        occurredOn: change.occurredOn,
                        startedAt: null,
                        seconds: change.minutes * 60,
                        unitCoins: change.unitCoins,
                        costCoins: (change.minutes * change.unitCoins) / 10,
                    })
                    break
            }
        }
        return cmd === 'plugin:event|listen' ? 1 : false
    })
    await page.setViewportSize(minimumViewport)
    await page.goto('/')
    await openEarnings(page)
    const ledger = earnings(page)
    const pointCards = ledger.getByRole('region', { name: '角色记录' })
    for (const name of ['角色甲', '角色乙']) {
        await expect(pointCards.getByRole('button', { name: `${name}，上线` })).toBeVisible()
    }
    const firstStop = pointCards.getByRole('button', { name: '角色甲，下线' })
    const manage = pointCards.getByRole('button', { name: '计时管理', exact: true })
    await manage.click()
    const manager = page.getByRole('dialog', { name: '计时管理' })
    await expect(manager.getByRole('button', { name: '关联档案' })).toHaveCount(0)
    await expect(manager.locator('.timer-overview')).toContainText('0 / 2')
    await manager.getByRole('button', { name: '角色甲，上线' }).press('Enter')
    await expect(manager.locator('.timer-overview')).toContainText('1 / 2')
    expect([...sessions.values()][0].roleId).toBe('auto_0')
    await page.keyboard.press('Escape')
    await expect(manage).toBeFocused()
    await expect(firstStop).toBeVisible()
    await pointCards.getByRole('button', { name: '角色乙，上线' }).click()
    await expect(pointCards.getByRole('button', { name: '角色乙，下线' })).toBeVisible()
    await page.reload()
    await openEarnings(page)
    await expect(firstStop).toBeVisible()
    await manage.click()
    await pointCards.getByRole('button', { name: /点价 1\.5 万/ }).click()
    const priceDialog = page.getByRole('dialog', { name: '设置点卡单价' })
    await expect(priceDialog.locator('form button[type=submit]')).toHaveText(['确认'])
    await expect(priceDialog.getByLabel('点卡单价（梦幻币 / 点）')).toHaveValue('1.5')
    await expect(priceDialog.getByText('万', { exact: true })).toBeVisible()
    await priceDialog.getByLabel('点卡单价（梦幻币 / 点）').fill('1')
    await priceDialog.getByRole('button', { name: '确认' }).click()
    await manage.click()
    await expect(pointCards.getByRole('button', { name: /点价 1 万/ })).toBeVisible()
    await page.keyboard.press('Escape')
    await firstStop.click()
    await expect(pointCards.getByRole('button', { name: '角色乙，下线' })).toBeVisible()
    await manage.click()
    await pointCards.getByRole('button', { name: '记录', exact: true }).click()
    const records = page.getByRole('dialog', { name: '点卡记录' })
    const history = records.getByRole('list', { name: '点卡记录' })
    await expect(history).toContainText('手动计时 · 10 分')
    await expect(history).toContainText('预计 15,000 币')
    await page.keyboard.press('Escape')
    await manage.click()
    await pointCards.getByRole('button', { name: '补记', exact: true }).click()
    const backfill = page.getByRole('dialog', { name: '补记在线时长' })
    await backfill.getByLabel('补记角色').selectOption({ label: '角色乙' })
    await backfill.getByLabel('补记日期', { exact: true }).fill('2024-02-29')
    await backfill.getByLabel('在线分钟数').fill('60')
    await backfill.getByRole('button', { name: '保存补记 · 预计 60,000 币' }).click()
    await expect(records.getByLabel('点卡月份', { exact: true })).toHaveValue('2024-02')
    await expect(history.getByRole('listitem')).toHaveCount(1)
    await expect(history).toContainText('角色乙')
    await expect(history).toContainText('预计 60,000 币')
    await expect(records.getByText('1 条角色记录 · 累计 1 小时 · 预计 60,000 币')).toBeVisible()
    await records.getByLabel('筛选点卡角色').selectOption({ label: '角色甲' })
    await expect(history).toHaveCount(0)
    await expect(ledger.getByRole('list', { name: '本月流水' })).toHaveCount(0)
    expect(await ledger.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
})

test('linking a legacy role distinguishes servers, retries the same link and preserves a timer if the profile goes missing', async ({
    page,
}) => {
    const profiles = ['甲区', '乙区'].map((server, i) => ({
        id: `p${i}`,
        roleId: `auto_${i}`,
        name: '青禾',
        server,
        revision: 3,
    }))
    const attempts: PointCardChange[] = []
    let running = true
    await mockDesktop(page, (cmd, { change }) => {
        if (cmd === 'list_point_cards')
            return {
                profiles,
                roles: [{ id: 'r1', name: '旧号' }],
                usage: { r1: 3 },
                unitCoins: 15000,
                roleLinks: attempts.length ? [{ roleId: 'r1', characterId: 'p1' }] : [],
                sessions: running
                    ? [
                          {
                              id: 's1',
                              roleId: 'r1',
                              occurredOn: '2026-12-14',
                              startedAt: Date.now(),
                              seconds: null,
                              unitCoins: 15000,
                              costCoins: null,
                          },
                      ]
                    : [],
            }
        if (cmd === 'change_point_cards' && change) {
            attempts.push(change)
            if (attempts.length === 1) throw new Error('lost reply')
            if (change.type === 'stop') running = false
        }
        return []
    })
    await page.setViewportSize(minimumViewport)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await openEarnings(page)
    const manage = earnings(page).getByRole('button', { name: '计时管理', exact: true })
    await manage.click()
    const openHistory = page
        .getByRole('dialog', { name: '计时管理' })
        .getByRole('button', { name: '记录', exact: true })
    const openLink = earnings(page).getByRole('button', { name: '历史角色归属' })
    await openHistory.click()
    await openLink.press('Enter')
    const dialog = page.getByRole('dialog', { name: '关联档案' })
    await dialog.getByLabel('账本角色', { exact: true }).selectOption('r1')
    await expect(dialog).toContainText('3 条计时和收益记录')
    await dialog.getByLabel('角色档案', { exact: true }).selectOption({ label: '青禾 · 乙区' })
    await dialog.getByRole('button', { name: '确认关联' }).press('Enter')
    await dialog.getByRole('button', { name: '重试点卡保存' }).click()
    await expect(dialog).toBeHidden()
    expect(attempts).toEqual(
        Array(2).fill({ type: 'link-role', request: { roleId: 'r1', characterId: 'p1', revision: 3, create: false } }),
    )
    await expect(earnings(page).getByRole('radio', { name: '青禾', exact: true })).toBeAttached()
    await expect(earnings(page).getByRole('button', { name: '青禾 #2，下线', exact: true })).toBeVisible()
    await expect(earnings(page)).not.toContainText('乙区')
    await manage.click()
    await openHistory.click()
    await openLink.click()
    await dialog.getByLabel('账本角色', { exact: true }).selectOption('r1')
    await expect(dialog).toContainText('请先结束该角色的计时')
    await page.keyboard.press('Escape')
    profiles.splice(1, 1)
    await page.reload()
    await openEarnings(page)
    await expect(earnings(page).getByRole('radio', { name: /青禾/ })).toHaveCount(1)
    await earnings(page)
        .getByRole('button', { name: /旧号 · 待核对，下线/ })
        .click()
    await expect(earnings(page).getByRole('button', { name: /待核对，上线/ })).toHaveCount(0)
    expect(attempts[2]).toEqual({ type: 'stop', id: 's1' })
    profiles.length = 0
    await manage.click()
    await openHistory.click()
    await openLink.click()
    await dialog.getByLabel('账本角色', { exact: true }).selectOption('r1')
    await dialog.getByLabel('角色档案', { exact: true }).selectOption({ label: '解除当前关联' })
    await expect(dialog).toContainText('仍保留在原账本角色下')
    await dialog.getByRole('button', { name: '确认解除关联' }).click()
    await expect(dialog).toBeHidden()
    expect(attempts[3]).toEqual({ type: 'unlink-role', roleId: 'r1', previous: 'p1' })
})

test('same-name characters keep distinct timer and quick entry IDs without showing servers', async ({ page }) => {
    const profiles = ['甲区', '乙区'].map((server, i) => ({ id: 'p' + i, name: '青禾', server, revision: 1 }))
    const roles = profiles.map((p, i) => ({ id: 'r' + i, name: '青禾 · ' + p.server }))
    await page.addInitScript(() => localStorage.setItem('aye.fantasy.characterOrder', JSON.stringify(['p1', 'p0'])))
    const roleLinks = profiles.map((p, i) => ({ roleId: roles[i].id, characterId: p.id }))
    const changes: PointCardChange[] = []
    await mockDesktop(page, (cmd, { change }) => {
        if (cmd === 'list_point_cards') return { roles, profiles, roleLinks, sessions: [], unitCoins: 15000 }
        if (cmd === 'change_point_cards' && change) changes.push(change)
        return []
    })
    await page.goto('/')
    await openEarnings(page)
    const view = earnings(page)
    await expect(view.getByRole('button', { name: '青禾，上线', exact: true })).toBeVisible()
    await view.getByRole('button', { name: '青禾 #2，上线', exact: true }).press('Enter')
    await expect.poll(() => changes.length).toBe(1)
    expect(changes[0]).toMatchObject({ type: 'start', roleId: 'r0' })
    const role = view.getByRole('radio', { name: '青禾 #2', exact: true })
    await role.press('Space')
    await expect(role).toBeChecked()
    await expect(role).toHaveValue('r0')
    await expect(view).not.toContainText(/甲区|乙区/)
})

test('ledger labels separate unlinked aliases, unavailable profiles and temporary read errors', async ({ page }) => {
    let failed = true
    await mockDesktop(page, (cmd) =>
        cmd === 'list_point_cards'
            ? {
                  profiles: failed ? null : [{ id: 'p', name: '青禾', server: '', revision: 1 }],
                  roles: [
                      { id: 'old', name: '青禾' },
                      { id: 'new', name: '青禾 #2' },
                      { id: 'other', name: '白露' },
                  ],
                  roleLinks: [
                      { roleId: 'new', characterId: 'p' },
                      { roleId: 'other', characterId: 'missing' },
                  ],
                  sessions: [],
                  unitCoins: 15000,
              }
            : [],
    )
    await page.goto('/')
    await openEarnings(page)
    const desk = earnings(page)
    await expect(desk.getByText('无法读取角色档案。')).toBeVisible()
    await expect(desk.getByRole('button', { name: /待核对/ })).toHaveCount(0)
    failed = false
    await desk.getByRole('button', { name: '重试', exact: true }).click()
    await expect(desk.getByRole('button', { name: /青禾 · .*上线/ })).toHaveCount(0)
    await expect(desk.getByRole('button', { name: '青禾，上线', exact: true })).toBeEnabled()
    await expect(desk.getByRole('radio', { name: /青禾 · / })).toHaveCount(0)
    await expect(desk.getByRole('button', { name: '白露 · 待核对，上线' })).toHaveCount(0)
})

test('a conflicting quick price shows the new quote before another confirmation', async ({ page }) => {
    const price = { id: 'gem', name: '金刚石', unitCoins: 810000 }
    const attempts: Request[] = []
    await mockDesktop(page, (cmd, args) => {
        if (cmd === 'list_point_cards') return { roles: [], sessions: [], unitCoins: 15000 }
        if (cmd === 'list_quick_items') return [price]
        if (cmd === 'save_quick_item' || cmd === 'save_earnings_entry') {
            attempts.push(args)
            price.unitCoins = 835000
            throw 'price-conflict'
        }
        return []
    })
    await page.goto('/')
    await openEarnings(page)
    const tile = earnings(page).getByRole('button', { name: '金刚石', exact: true })
    await tile.click({ button: 'right' })
    const dialog = page.getByRole('dialog', { name: '金刚石' })
    const unit = dialog.getByLabel('单价', { exact: true })
    await unit.fill('82')
    await unit.press('Enter')
    await expect(dialog.getByRole('alert')).toContainText('单价已变更')
    await expect(unit).toHaveValue('83.5')
    await dialog.getByRole('button', { name: '确认' }).click()
    await expect(dialog).toBeHidden()
    await expect(tile).toHaveText('83.5 万')
    expect(attempts).toHaveLength(1)
})

test('reversed split selection keeps the same remainder order on first pricing and repeat clicks', async ({ page }) => {
    const entries: EarningsEntry[] = []
    await mockDesktop(page, (cmd, { entry }) => {
        if (cmd === 'list_point_cards')
            return {
                roles: [
                    { id: 'a', name: '甲' },
                    { id: 'b', name: '乙' },
                ],
                sessions: [],
                unitCoins: 15000,
            }
        if (cmd === 'save_earnings_entry' && entry) entries.push(entry)
        if (cmd === 'list_quick_entries_for_day') return entries
        return []
    })
    await page.goto('/')
    await openEarnings(page)
    const view = earnings(page)
    await view.getByRole('button', { name: '多人分账' }).click()
    for (const name of ['乙', '甲']) await view.getByRole('checkbox', { name }).press('Space')
    const tile = view.getByRole('button', { name: '金刚石', exact: true })
    await tile.click()
    const unit = page.getByRole('dialog', { name: '金刚石' }).getByLabel('单价', { exact: true })
    await unit.fill('0.0005')
    await unit.press('Enter')
    await expect(tile).toHaveText('0.0005 万')
    await tile.click()
    await expect.poll(() => entries.length).toBe(2)
    expect(entries.map((row) => row.quick?.splitRoleIds)).toEqual([
        ['a', 'b'],
        ['a', 'b'],
    ])
    await expect(view.getByRole('list', { name: '今日速记明细' }).getByRole('listitem')).toHaveCount(1)
})

test('a fixed tile saves a right-click edit without a receipt and its price is a one-click target', async ({
    page,
}) => {
    await page.setViewportSize(minimumViewport)
    const saved: EarningsEntry[] = []
    const prices: QuickItem[] = []
    await mockDesktop(page, (cmd, { entry, item }) => {
        if (cmd === 'list_point_cards') return { roles: [], sessions: [], unitCoins: 15000 }
        if (cmd === 'list_quick_items') return prices
        if (cmd === 'save_quick_item' && item) prices.push(item)
        if (cmd === 'save_earnings_entry' && entry) saved.push(entry)
        if (cmd === 'list_quick_entries_for_day') return saved
        return []
    })
    await page.goto('/')
    await openEarnings(page)
    const tile = earnings(page).getByRole('button', { name: '金刚石', exact: true })
    const modal = page.getByRole('dialog', { name: '金刚石' })
    await tile.click({ button: 'right' })
    await expect(modal.locator('form input')).toHaveCount(1)
    await expect(modal.locator('form button[type=submit]')).toHaveText(['确认'])
    await expect(modal.getByText('万', { exact: true })).toBeVisible()
    const suffix = await modal.getByText('万', { exact: true }).boundingBox()
    const field = await modal.getByLabel('单价', { exact: true }).boundingBox()
    expect(suffix!.x + suffix!.width).toBeLessThanOrEqual(field!.x + field!.width + 1)
    await expect(modal.getByLabel('单价', { exact: true })).toHaveAttribute('inputmode', 'decimal')
    await modal.getByLabel('单价', { exact: true }).fill('81.00001')
    await page.keyboard.press('Enter')
    await expect(modal.getByRole('alert')).toContainText('最多四位小数')
    expect(prices).toHaveLength(0)
    await modal.getByLabel('单价', { exact: true }).fill('81')
    await page.keyboard.press('Enter')
    await expect(modal).toBeHidden()
    await expect(tile).toHaveText('81 万')
    expect(saved).toHaveLength(0)
    await tile.locator('.earnings-price-chip').click()
    await expect.poll(() => saved.length).toBe(1)
    expect(saved[0].quick).toMatchObject({ unitCoins: 810000, quantity: 1 })
    await tile.press('Shift+F10')
    await expect(modal.getByLabel('单价', { exact: true })).toHaveValue('81')
    await modal.getByLabel('单价', { exact: true }).fill('82.5')
    await modal.getByRole('button', { name: '确认' }).click()
    await expect(tile).toHaveText('82.5 万')
    const label = tile.locator('.earnings-price-chip')
    const fits = () =>
        label.evaluate(
            (el) =>
                el.scrollWidth <= el.clientWidth && el.clientHeight < 2 * parseFloat(getComputedStyle(el).lineHeight),
        )
    expect(await fits()).toBe(true)
    expect(saved).toHaveLength(1)
    await tile.click()
    await expect.poll(() => saved[1]?.amountCoins).toBe(825000)
    expect(saved[0].amountCoins).toBe(810000)
    await tile.click({ button: 'right' })
    await modal.getByLabel('单价', { exact: true }).fill('0.0001')
    await page.keyboard.press('Enter')
    await expect(tile).toHaveText('0.0001 万')
    expect(await fits()).toBe(true)
    await tile.click()
    await expect.poll(() => saved[2]?.amountCoins).toBe(1)
    const floating = earnings(page).getByRole('button', { name: '魔兽要诀', exact: true })
    const once = page.getByRole('dialog', { name: '魔兽要诀' })
    await floating.click({ button: 'right' })
    await expect(once).toBeHidden()
    await floating.click()
    await expect(once.locator('form button[type=submit]')).toHaveText(['确认'])
    await once.getByLabel('单价', { exact: true }).fill('0.5')
    await once.getByRole('button', { name: '确认' }).click()
    await expect.poll(() => saved[3]?.amountCoins).toBe(5000)
    await floating.click()
    await expect(once.getByLabel('单价', { exact: true })).toHaveValue('')
    expect(prices.some((p) => p.name === '魔兽要诀')).toBe(false)
})

test('locked quick entry stays open on workspace shortcuts and retries the combined command', async ({ page }) => {
    const attempts: Request[] = []
    const priceOnly: Request[] = []
    await mockDesktop(page, (cmd, args) => {
        if (cmd === 'list_quick_items' || cmd === 'list_quick_entries_for_day') return []
        if (cmd === 'list_point_cards') return { roles: [], sessions: [], unitCoins: 15000 }
        if (cmd === 'save_quick_item') priceOnly.push(args)
        if (cmd === 'save_earnings_entry') {
            attempts.push(args)
            if (attempts.length === 1) throw new Error('lost response')
        }
        return cmd === 'plugin:event|listen' ? 1 : false
    })
    await page.goto('/')
    await openEarnings(page)
    await earnings(page).getByRole('button', { name: '金刚石', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '金刚石' })
    await dialog.getByLabel('单价', { exact: true }).fill('0.01')
    await dialog.getByRole('button', { name: '确认' }).click()
    await expect(dialog.getByRole('button', { name: '重试速记保存' })).toBeVisible()
    await page.keyboard.press('Control+1')
    await page.keyboard.press('Control+2')
    await expect(dialog).toBeVisible()
    await expect(earnings(page)).toBeVisible()
    await dialog.getByRole('button', { name: '重试速记保存' }).click()
    await expect(dialog).toBeHidden()
    expect(priceOnly).toEqual([])
    expect(attempts).toHaveLength(2)
    expect(attempts[0]).toMatchObject({ preset: { unitCoins: 100 }, entry: { amountCoins: 100 } })
    expect(attempts[1]).toEqual(attempts[0])
})

test(
    'all data import accepts only current ledger files and confirms replacement before refreshing',
    { tag: '@fantasy.backup' },
    async ({ page }) => {
        const base = { format: 'aye-earnings', entries: [], quickItems: [], quickPresets: {} }
        const backup = JSON.stringify({ ...base, version: 4, pointCards: { sessions: [] }, roleLinks: [] })
        const submitted: string[] = []
        let restored = false
        await mockDesktop(page, (cmd, args) => {
            if (cmd === 'list_quick_items') return []
            if (cmd === 'list_point_cards') return { roles: [], sessions: [], unitCoins: 15000 }
            if (cmd === 'list_quick_entries_for_day')
                return restored
                    ? [
                          {
                              id: 'restored',
                              occurredOn: args.day,
                              direction: 'income',
                              note: '',
                              amountCoins: 300,
                              quick: { name: '恢复的物品', quantity: 1, unitCoins: 300 },
                          },
                      ]
                    : []
            if (cmd === 'export_earnings_backup') return backup
            if (cmd === 'restore_earnings_backup' && args.backup) {
                submitted.push(args.backup)
                restored = true
            }
            return cmd === 'plugin:event|listen' ? 1 : false
        })
        await page.goto('/')
        await openEarnings(page)
        await expect(earnings(page).getByRole('button', { name: /备份|导入|导出/ })).toHaveCount(0)
        const nav = page.getByRole('navigation', { name: '梦幻助手二级导航' })
        await nav.getByRole('button', { name: '助手设置' }).click()
        await expect(page.getByRole('button', { name: /导出账本|导入账本/ })).toHaveCount(0)
        await page.getByRole('button', { name: '导入助手数据' }).click()
        const dialog = page.getByRole('dialog', { name: '导入助手数据' })
        const linked = {
            ...base,
            version: 4,
            pointCards: { sessions: [{ seconds: null }] },
            roleLinks: [{ roleId: 'r', characterId: 'p' }],
        }
        const file = dialog.getByLabel('助手备份文件', { exact: true })
        const timed = {
            ...base,
            version: 4,
            roleLinks: [],
            pointCards: { sessions: [{ seconds: null, automatic: true }, { seconds: null }] },
        }
        for (const invalid of [
            { ...linked, version: 2 },
            { ...linked, version: 3 },
            { ...linked, roleLinks: undefined },
            { ...timed, roleLinks: null },
        ]) {
            await file.setInputFiles({
                name: 'invalid.json',
                mimeType: 'application/json',
                buffer: Buffer.from(JSON.stringify(invalid)),
            })
            await expect(dialog.getByRole('alert')).toContainText('不是有效的 Aye 助手备份')
            await expect(dialog.getByRole('button', { name: '替换并导入' })).toBeDisabled()
        }
        await file.setInputFiles({
            name: 'timed.json',
            mimeType: 'application/json',
            buffer: Buffer.from(JSON.stringify(timed)),
        })
        await expect(dialog).toContainText('1 个进行中的计时、0 个关联')
        await expect(dialog).toContainText('恢复后自动计时关闭')
        await file.setInputFiles({
            name: 'linked.json',
            mimeType: 'application/json',
            buffer: Buffer.from(JSON.stringify(linked)),
        })
        await expect(dialog).toContainText('1 个进行中的计时、1 个关联')
        await expect(dialog).toContainText('只替换本机日常收益')
        expect(submitted).toEqual([])
        await file.setInputFiles({ name: 'ledger.json', mimeType: 'application/json', buffer: Buffer.from(backup) })
        await expect(dialog).toContainText('0 个进行中的计时、0 个关联')
        await dialog.getByRole('button', { name: '替换并导入' }).click()
        await expect(dialog).toBeHidden()
        await expect(page.getByRole('status').filter({ hasText: '已恢复备份' })).toBeVisible()
        await nav.getByRole('button', { name: '日常收益' }).click()
        await expect(earnings(page).getByRole('list', { name: '今日速记明细' })).toContainText('恢复的物品')
        expect(submitted).toEqual([backup])
    },
)

test('quick split stores one receipt and correction can move it to a different month', async ({ page }) => {
    let saved: EarningsEntry | undefined
    let writes = 0
    await mockDesktop(page, (command, request) => {
        if (command === 'list_point_cards')
            return {
                roles: [
                    { id: 'a', name: '角色甲' },
                    { id: 'b', name: '角色乙' },
                ],
                unitCoins: 15000,
                sessions: [],
            }
        if (command === 'list_quick_items') return [{ id: 'gem', name: '金刚石', unitCoins: 5 }]
        if (command === 'save_earnings_entry') {
            saved = request.entry
            writes += 1
            return
        }
        if (command === 'correct_earnings_entry') {
            saved = { ...request.replacement!, revision: 1 }
            return saved
        }
        if (command === 'list_quick_entries_for_day') return saved?.occurredOn === request.day ? [saved] : []
        if (command === 'list_earnings_month') return saved?.occurredOn.startsWith(request.month!) ? [saved] : []
        return []
    })
    await page.setViewportSize(minimumViewport)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await openEarnings(page)
    const ledger = earnings(page)
    await ledger.getByRole('button', { name: '多人分账' }).click()
    await ledger.getByRole('checkbox', { name: '角色甲' }).press('Space')
    await ledger.getByRole('checkbox', { name: '角色乙' }).press('Space')
    await ledger.getByRole('button', { name: '金刚石', exact: true }).click()
    const today = ledger.getByRole('list', { name: '今日速记明细' })
    const quickRow = today.getByRole('button', { name: /金刚石.*2人分账/ })
    await expect(quickRow).toBeVisible()
    await quickRow.press('Enter')
    await expect(page.getByRole('dialog', { name: '更正收益流水' })).toContainText('角色甲：3 币 · 角色乙：2 币')
    await page.keyboard.press('Escape')
    await expect(quickRow).toBeFocused()
    expect(writes).toBe(1)
    expect(saved?.quick?.splitRoleIds).toEqual(['a', 'b'])
    const currentMonth = saved!.occurredOn.slice(0, 7)
    const destination = currentMonth === '2024-01' ? '2024-02-01' : '2024-01-01'
    await ledger.getByRole('button', { name: '历史流水' }).click()
    const history = page.getByRole('dialog', { name: '收益流水' })
    await history.getByLabel('筛选流水日期').selectOption({ index: 1 })
    await history.getByLabel('筛选收益角色').selectOption('b')
    await expect(history.getByRole('listitem')).toHaveCount(1)
    await history.getByLabel('查找物品或备注').fill('不会命中')
    await expect(history.getByText('没有符合筛选条件的收益流水。')).toBeVisible()
    await expect(history.getByRole('listitem')).toHaveCount(0)
    await history.getByLabel('查找物品或备注').fill('金刚')
    await history.getByRole('button', { name: '更正' }).press('Enter')
    const correction = page.getByRole('dialog', { name: '更正收益流水' })
    await expect(correction.getByLabel('发生日期', { exact: true })).toBeFocused()
    await correction.getByLabel('发生日期', { exact: true }).fill(destination)
    await expect(correction.getByLabel('单价（梦幻币）')).toHaveValue('0.0005')
    await correction.getByLabel('单价（梦幻币）').fill('0.0007')
    await correction.getByRole('button', { name: '保存更正' }).click()
    await expect(history.getByText('这个月还没有记录。')).toBeVisible()
    await history.getByLabel('账目月份', { exact: true }).fill(destination.slice(0, 7))
    await expect(history.getByRole('list')).toContainText('角色甲：4 币 · 角色乙：3 币')
    expect(saved?.amountCoins).toBe(7)
    expect(writes).toBe(1)
})

test('merged receipts page by original entry and keep the full report and split amounts while browsing', async ({
    page,
}) => {
    await page.setViewportSize(minimumViewport)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 11, 20, 17, 30))
    const roles = [
        { id: 'a', name: '归岚' },
        { id: 'b', name: '青禾' },
    ]
    const entries: EarningsEntry[] = Array.from({ length: 65 }, (_, i) => ({
        id: 'row' + i,
        occurredOn: '2026-12-20',
        direction: 'income',
        note: '来源 ' + i,
        amountCoins: 101,
        quick: { name: '金刚石', unitCoins: 101, quantity: 1, splitRoleIds: ['a', 'b'] },
    }))
    await mockDesktop(page, (cmd, args) => {
        if (cmd === 'list_point_cards') return { roles, sessions: [], unitCoins: 15000 }
        if (cmd === 'list_earnings_month') return args.month === '2026-12' ? entries : []
        if (cmd === 'list_quick_entries_for_day') return entries
        if (cmd === 'list_quick_items') return []
        return cmd === 'plugin:event|listen' ? 1 : false
    })
    await page.goto('/')
    await openEarnings(page)
    const view = earnings(page)
    const receipt = view.getByRole('list', { name: '今日速记明细' }).getByRole('button', { name: /金刚石/ })
    const detail = page.getByRole('dialog', { name: '收获详情' })
    const last = detail.getByRole('button', { name: '第 9 页' })
    await receipt.press('Enter')
    await expect(detail.getByRole('listitem')).toHaveCount(8)
    await last.press('Enter')
    await expect(detail.getByRole('listitem')).toHaveCount(1)
    await detail.getByRole('button', { name: '更正' }).press('Enter')
    await expect(page.getByRole('dialog', { name: '更正收益流水' }).getByLabel('备注')).toHaveValue('来源 64')
    await page.keyboard.press('Escape')
    await expect(detail.getByRole('button', { name: '更正' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(receipt).toBeFocused()
    await expect(view.locator('.earnings-list li')).toHaveCount(0)
    await view.getByRole('button', { name: '台账', exact: true }).press('Enter')
    const board = page.getByRole('dialog', { name: '收益台账' })
    await board.getByLabel('角色', { exact: true }).selectOption('a')
    const card = board.getByRole('group', { name: '近期收获' }).getByRole('button')
    await expect(card).toContainText('×65')
    await card.press('Enter')
    await expect(detail.locator('.entry-detail')).toHaveCount(8)
    await expect(detail.locator('.harvest-total')).toContainText('3,315 币')
    await expect(last).toBeInViewport()
    await last.press('Enter')
    await expect(detail.locator('.entry-detail')).toHaveCount(1)
    await expect(detail).toContainText('来源 64')
    await expect(detail).toContainText('归岚：51 币')
    await expect(detail.locator('.harvest-total')).toContainText('65 笔')
    await page.keyboard.press('Escape')
    await expect(card).toBeFocused()
    await card.press('Enter')
    await expect(detail.locator('.entry-detail').first()).toContainText('来源 0')
})

test('today groups matching receipts, keeps fees optional and filters harvest cards without rewriting income', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1360, height: 900 })
    await page.clock.setFixedTime(new Date(2026, 11, 20, 17, 30))
    const today = '2026-12-20'
    const roles = [
        { id: 'one', name: '归岚' },
        { id: 'two', name: '青禾' },
    ]
    const items = ['金刚石', '定魂珠', '夜光珠', '避水珠', '龙鳞', '彩果'].map((name, i) => ({
        id: 'item' + i,
        name,
        unitCoins: [810000, 760000, 180000, 110000, 250000, 460000][i],
    }))
    let entries: EarningsEntry[] = Array.from({ length: 20 }, (_, i) => {
        const { name, unitCoins } = items[i < 2 ? 0 : i % items.length]
        const quantity = 1 + (i % 3)
        return {
            id: 'entry' + i,
            occurredOn: i < 6 ? today : '2026-12-' + (20 - Math.floor(i / 3)),
            direction: 'income',
            amountCoins: unitCoins * quantity,
            note: '',
            recordedAt: new Date(2026, 11, 20, 17 - i, 15).getTime(),
            quick: { name, unitCoins, quantity, roleId: i < 2 ? 'one' : 'two' },
        }
    })
    const sessions = [
        {
            id: 'active',
            startedAt: new Date(2026, 11, 20, 14, 30).getTime(),
            roleId: 'one',
            seconds: null,
            costCoins: null,
            unitCoins: 15000,
            occurredOn: today,
        },
    ]
    let automatic = false
    let billingPaused = false
    await mockDesktop(page, (cmd, { change, month, day, entry }) => {
        if (cmd === 'list_point_cards') return { sessions, roles, automatic, billingPaused, unitCoins: 15000 }
        if (cmd === 'change_point_cards' && change?.type === 'automatic') automatic = change.enabled
        if (cmd === 'change_point_cards' && change?.type === 'billing') billingPaused = !change.enabled
        if (cmd === 'list_quick_entries_for_day') return entries.filter((row) => row.occurredOn === day)
        if (cmd === 'list_earnings_month') return entries.filter((row) => row.occurredOn.startsWith(month!))
        if (cmd === 'list_quick_items') return items
        if (cmd === 'remove_earnings_entry') entries = entries.filter((e) => e.id !== entry?.id)
        return cmd === 'plugin:event|listen' ? 1 : false
    })
    await page.goto('/')
    await openEarnings(page)
    const view = earnings(page)
    const receipts = view.getByRole('list', { name: '今日速记明细' })
    await expect(view.getByRole('radiogroup', { name: '流水视图' })).toHaveCount(0)
    await expect(view.getByRole('region', { name: '今日收益' })).toContainText('03:00')
    await expect(receipts.getByRole('listitem')).toHaveCount(5)
    await receipts.getByRole('button', { name: /金刚石.*×3/ }).click()
    await expect(page.getByRole('dialog').getByRole('listitem')).toHaveCount(2)
    await page.keyboard.press('Escape')
    await view.getByRole('button', { name: '台账', exact: true }).click()
    const board = page.getByRole('dialog', { name: '收益台账' })
    const cards = board.getByRole('group', { name: '近期收获' }).getByRole('button')
    await expect(cards).toHaveCount(6)
    await expect(cards.first()).toContainText('×6')
    await expect(board.locator('.zj-pagination')).toHaveCount(0)
    await board.getByText('自然月', { exact: true }).click()
    await expect(board.locator('.curve button')).toHaveCount(31)
    await board.getByLabel('台账月份', { exact: true }).fill('2024-02')
    await expect(board.locator('.curve button')).toHaveCount(29)
    await expect(cards).toHaveCount(0)
    await board.getByLabel('台账月份', { exact: true }).fill('2026-12')
    await board.getByRole('button', { name: '角色对比' }).click()
    const comparison = page.getByRole('dialog', { name: '全部角色对比' })
    await expect(comparison.getByRole('button', { name: /归岚/ })).toContainText('243 万')
    await comparison.getByRole('button', { name: /归岚/ }).press('Enter')
    await expect(board.getByLabel('角色', { exact: true })).toHaveValue('one')
    await board.getByText('近 30 天', { exact: true }).click()
    await expect(board.locator('.curve button')).toHaveCount(30)
    await board.getByLabel('角色', { exact: true }).selectOption('one')
    await expect(board.locator('.report-summary')).toContainText('243 万')
    await expect(board.locator('.report-summary')).toContainText('27 万')
    await page.clock.setFixedTime(new Date(2026, 11, 20, 17, 40))
    await expect(board.locator('.report-summary')).toContainText('03:10')
    await expect(board.locator('.report-summary')).toContainText('28.5 万')
    await board.locator('.curve button').first().focus()
    await expect(board.locator('.curve-hint')).toContainText('11/21')
    await board.locator('.ranking > button').first().click()
    await board.locator('.curve button').first().click()
    await expect(cards).toHaveCount(0)
    await board.locator('.curve button').last().click()
    await expect(cards).toHaveCount(1)
    await expect(cards.first()).toContainText('×3')
    await cards.first().press('Enter')
    await expect(page.getByRole('dialog', { name: '收获详情' }).locator('.entry-detail')).toHaveCount(2)
    await expect(page.getByRole('dialog', { name: '收获详情' })).toContainText('810,000')
    await page.keyboard.press('Escape')
    await page.setViewportSize(minimumViewport)
    expect(await board.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
    await page.keyboard.press('Escape')
    await view.getByRole('button', { name: '撤回上笔' }).click()
    await page.getByRole('button', { name: '确认删除' }).click()
    await expect(receipts.getByRole('listitem')).toHaveCount(5)
    await expect(receipts.getByRole('button', { name: /金刚石.*×2/ })).toBeVisible()
    expect(entries[0].id).toBe('entry1')
    for (const label of ['记录点卡', '自动计时']) {
        const toggle = view.getByRole('switch', { name: label })
        await toggle.press('Space')
        await expect(toggle).toBeChecked({ checked: label === '自动计时' })
    }
    expect(automatic && billingPaused).toBe(true)
})

test('the ledger uses only its own prices and can draft a one-off change without replacing a fixed price', async ({
    page,
}) => {
    const attempts: Request[] = []
    const price = { id: 'gem', name: '金刚石', unitCoins: 32000 }
    const marketReads: string[] = []
    await mockDesktop(page, (cmd, args) => {
        if (cmd === 'list_quick_items') return [price]
        if (cmd === 'list_point_cards') return { roles: [], sessions: [], unitCoins: 15000 }
        if (cmd.startsWith('list_market_')) marketReads.push(cmd)
        if (cmd === 'list_quick_entries_for_day') return []
        if (cmd === 'save_earnings_entry') attempts.push(args)
        return cmd === 'plugin:event|listen' ? 1 : false
    })
    await page.goto('/')
    await openEarnings(page)
    const view = earnings(page)
    await expect(view.getByText('行情', { exact: true })).toHaveCount(0)
    await view.getByRole('button', { name: '金刚石', exact: true }).click({ button: 'right' })
    const dialog = page.getByRole('dialog', { name: '金刚石' })
    await expect(dialog.getByLabel('单价', { exact: true })).toHaveValue('3.2')
    await page.keyboard.press('Escape')
    await view.getByRole('button', { name: '金刚石', exact: true }).press('Shift+Enter')
    await expect(dialog.getByLabel('数量', { exact: true })).toBeFocused()
    await page.keyboard.press('2')
    await expect(dialog.getByLabel('数量', { exact: true })).toHaveValue('2')
    await dialog.getByLabel('单价', { exact: true }).fill('4.6')
    await dialog.getByRole('button', { name: '存草稿' }).click()
    await page.keyboard.press('Control+1')
    await expect(page.getByRole('region', { name: '首页', exact: true })).toBeVisible()
    await openEarnings(page)
    await view.getByRole('button', { name: '继续填写' }).click()
    await expect(dialog.getByLabel('数量', { exact: true })).toHaveValue('2')
    await dialog.getByRole('button', { name: /记收入/ }).click()
    await expect(dialog).toBeHidden()
    expect(attempts[0].entry).toMatchObject({ direction: 'income', amountCoins: 92000 })
    expect(marketReads).toEqual([])
    expect(attempts[0].preset).toBeUndefined()
    await expect(view.getByRole('button', { name: '金刚石', exact: true })).toHaveText('3.2 万')
    await expect(view.getByLabel('下笔数量')).toHaveCount(0)
})

test('a one-off role, canceled edits and restored split drafts never replace the quick role', async ({ page }) => {
    const roles = [
        { id: 'a', name: '归岚' },
        { id: 'b', name: '青禾' },
    ]
    const saved: EarningsEntry[] = []
    await mockDesktop(page, (cmd, { entry }) => {
        if (cmd === 'list_point_cards') return { roles, unitCoins: 15000, sessions: [] }
        if (cmd === 'list_quick_items') return [{ id: 'gem', name: '金刚石', unitCoins: 7 }]
        if (cmd === 'save_earnings_entry' && entry) saved.unshift(entry)
        if (cmd === 'list_quick_entries_for_day') return saved
        return []
    })
    await page.setViewportSize(minimumViewport)
    await page.goto('/')
    await openEarnings(page)
    const view = earnings(page)
    const role = view.getByRole('radiogroup', { name: '速记角色' }).getByRole('radio', { name: '归岚' })
    const dialog = page.getByRole('dialog', { name: '金刚石' })
    const tile = view.getByRole('button', { name: '金刚石', exact: true })
    const split = view.getByRole('button', { name: '多人分账' })
    const resume = view.getByRole('button', { name: '继续填写' })
    await role.press('Space')
    await tile.click({ modifiers: ['Shift'] })
    await dialog.getByRole('radio', { name: '青禾' }).press('Space')
    await dialog.getByRole('button', { name: '取消' }).click()
    await expect(role).toBeChecked()
    await tile.click({ modifiers: ['Shift'] })
    await dialog.getByRole('radio', { name: '青禾' }).press('Space')
    await dialog.getByRole('button', { name: '存草稿' }).click()
    await resume.click()
    await expect(dialog.getByRole('radio', { name: '青禾' })).toBeChecked()
    await page.keyboard.press('Escape')
    await expect(role).toBeChecked()
    await tile.click()
    await expect.poll(() => saved[0]?.quick?.roleId).toBe('a')
    await resume.click()
    await dialog.getByRole('button', { name: /记收入/ }).click()
    await expect.poll(() => saved[0]?.quick?.roleId).toBe('b')
    await expect(role).toBeChecked()
    await split.click()
    await tile.click()
    await expect(view.getByRole('alert')).toContainText('至少两个角色')
    expect(saved).toHaveLength(2)
    await view.getByRole('checkbox', { name: '青禾' }).press('Space')
    await tile.click({ modifiers: ['Shift'] })
    await dialog.getByRole('button', { name: '存草稿' }).click()
    await split.click()
    await resume.click()
    await expect(dialog.getByRole('checkbox', { name: '归岚' })).toBeChecked()
    await expect(dialog.getByRole('checkbox', { name: '青禾' })).toBeChecked()
    await dialog.getByRole('button', { name: /记收入/ }).click()
    await expect.poll(() => saved[0]?.quick?.splitRoleIds).toEqual(['a', 'b'])
    await expect(role).toBeChecked()
    await tile.click()
    await expect.poll(() => saved[0]?.quick?.roleId).toBe('a')
    await tile.click({ modifiers: ['Shift'] })
    await dialog.getByRole('radio', { name: '青禾' }).press('Space')
    await dialog.getByRole('button', { name: '存草稿' }).click()
    roles.pop()
    await page.keyboard.press('Control+1')
    await openEarnings(page)
    await resume.click()
    await expect(dialog.getByRole('alert')).toContainText('草稿角色不可用')
    await dialog.getByRole('button', { name: /记收入/ }).click()
    await expect(dialog).toBeVisible()
    expect(saved).toHaveLength(4)
    await dialog.getByRole('radio', { name: '归岚' }).press('Space')
    await dialog.getByRole('button', { name: /记收入/ }).click()
    await expect.poll(() => saved.length).toBe(5)
    expect(saved[0].quick?.roleId).toBe('a')
})

test('the compact desktop keeps five timers, quick actions and new receipts visible and pages history', async ({
    page,
}) => {
    await page.setViewportSize(minimumViewport)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 11, 20, 17, 30))
    const today = '2026-12-20'
    const roles = ['归岚', '青禾', '长安城的风', '浮生半日闲', '云间月'].map((name) => ({ id: name, name }))
    const quick = { name: '金刚石', unitCoins: 810000, quantity: 1 }
    const entries: EarningsEntry[] = Array.from({ length: 24 }, (_, i) => ({
        id: 'old' + i,
        occurredOn: today,
        direction: 'income',
        amountCoins: quick.unitCoins,
        note: '',
        quick: { ...quick, name: i === 0 ? quick.name : '珍珠' + i, splitRoleIds: roles.map((r) => r.id) },
    }))
    await mockDesktop(page, (cmd, { entry, month }) => {
        if (cmd === 'list_point_cards')
            return {
                roles,
                sessions: roles.map(({ id }) => ({
                    id,
                    roleId: id,
                    occurredOn: today,
                    seconds: null,
                    costCoins: null,
                    unitCoins: 15000,
                    startedAt: new Date(2026, 11, 20, 14, 30).getTime(),
                })),
                unitCoins: 15000,
            }
        if (cmd === 'list_quick_items') return [{ ...quick, id: 'gem' }]
        if (cmd === 'list_quick_entries_for_day') return entries
        if (cmd === 'list_earnings_month') return month === '2026-12' ? entries : []
        if (cmd === 'save_earnings_entry' && entry) entries.unshift(entry)
        if (cmd === 'remove_earnings_entry' && entry)
            entries.splice(
                entries.findIndex((row) => row.id === entry.id),
                1,
            )
        return []
    })
    await page.goto('/')
    await openEarnings(page)
    const view = earnings(page)
    const grid = view.locator('.earnings-item-grid')
    await expect(view.getByRole('radiogroup', { name: '速记角色' }).getByRole('radio')).toHaveCount(6)
    await expect(view.getByRole('radiogroup', { name: '速记角色' })).toBeInViewport({ ratio: 1 })
    await expect(grid.locator('li').last()).toBeInViewport({ ratio: 1 })
    expect(await view.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true)
    await expect(grid.getByRole('button', { name: '高级召唤兽内丹', exact: true })).toHaveText('')
    await view.getByRole('button', { name: '台账', exact: true }).click()
    const board = page.getByRole('dialog', { name: '收益台账' })
    await board.getByLabel('角色', { exact: true }).selectOption('归岚')
    const cards = board.getByRole('group', { name: '近期收获' })
    const row = cards.getByRole('button').first()
    await expect(row).toContainText('金刚石')
    await expect(row).toContainText('×1')
    await expect(cards.getByRole('button')).toHaveCount(24)
    expect(await cards.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
    await cards.getByRole('button').last().focus()
    await expect(cards.getByRole('button').last()).toBeInViewport({ ratio: 1 })
    expect(await cards.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    await row.focus()
    expect(
        await board
            .locator('.zj-dialog-body')
            .first()
            .evaluate((el) => el.scrollHeight <= el.clientHeight),
    ).toBe(true)
    await row.press('Enter')
    await expect(page.getByRole('dialog', { name: '收获详情' })).toContainText('归岚：162,000 币')
    await page.keyboard.press('Escape')
    await expect(row).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(board).toBeHidden()
    const list = view.locator('.earnings-receipts')
    await list.evaluate((el) => {
        el.scrollTop = el.scrollHeight
    })
    expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    const tile = grid.getByRole('button', { name: '金刚石', exact: true })
    await tile.locator('.earnings-price-chip').click()
    await expect(grid.locator('.quick-confirmed')).toHaveText('+1')
    await expect(list.locator('li.just-recorded')).toContainText('×1')
    await expect(tile).toBeFocused()
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBe(0)
    await view.getByRole('button', { name: '历史流水' }).click()
    const history = page.getByRole('dialog', { name: '收益流水' })
    await expect(history.getByRole('listitem')).toHaveCount(8)
    await history.getByRole('button', { name: '第 4 页' }).click()
    await expect(history.getByRole('listitem')).toHaveCount(1)
    await history.getByRole('button', { name: '删除记录' }).click()
    const confirm = page.getByRole('dialog', { name: '删除记录' })
    await expect(confirm.getByRole('button', { name: '取消' })).toBeFocused()
    await expect(confirm).toContainText('珍珠23 ×1')
    await expect(confirm).toContainText('归岚：162,000 币')
    await confirm.getByRole('button', { name: '确认删除' }).click()
    await expect(history.getByRole('listitem')).toHaveCount(8)
    await expect(history.getByRole('button', { name: '第 3 页' })).toHaveAttribute('aria-current', 'page')
    await history.getByLabel('查找物品或备注').fill('金刚石')
    await expect(history.getByRole('listitem')).toHaveCount(2)
    await history.getByRole('button', { name: '清除筛选' }).click()
    await expect(history.getByRole('listitem')).toHaveCount(8)
})

test('English ledger actions, split receipts and report controls fit the minimum window', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('aye.settings.language', 'en-US'))
    await page.setViewportSize(minimumViewport)
    const roles = [
        { id: 'one', name: 'A' },
        { id: 'two', name: 'B' },
    ]
    await mockDesktop(page, (cmd, { day }) => {
        if (cmd === 'list_point_cards') return { roles, sessions: [], unitCoins: 15000 }
        if (cmd === 'list_quick_items') return [{ id: 'gem', name: '金刚石', unitCoins: 825000 }]
        if (cmd === 'list_quick_entries_for_day')
            return [
                {
                    id: 'gem',
                    direction: 'income',
                    occurredOn: day,
                    note: '',
                    amountCoins: 810000,
                    quick: { name: '金刚石', quantity: 1, unitCoins: 810000, splitRoleIds: ['one', 'two'] },
                },
            ]
        return []
    })
    await page.goto('/')
    const entry = page.getByRole('navigation').first().getByRole('button', { name: 'Fantasy Assistant', exact: true })
    await entry.click()
    if ((await entry.getAttribute('aria-expanded')) === 'true') {
        await page
            .getByRole('navigation', { name: 'Fantasy Assistant navigation' })
            .getByRole('button', { name: 'Daily earnings' })
            .click()
    }
    const view = page.locator('.earnings-view')
    await expect(view.getByRole('button', { name: /Backup|Export ledger|Import ledger/ })).toHaveCount(0)
    await expect(view.locator('.earnings-receipts')).toContainText('2-way split')
    await expect(view.locator('.earnings-receipts')).toContainText('+810K')
    const price = view.locator('.earnings-price-chip').filter({ hasText: '82.5 ×10k' })
    await expect(price).toBeVisible()
    expect(await price.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await expect(view.getByRole('button', { name: 'Prices', exact: true })).toHaveCount(0)
    await view.getByRole('button', { name: 'Report', exact: true }).click()
    const report = page.getByRole('dialog', { name: 'Earnings report' })
    await expect(report).toContainText('Daily trend')
    await expect(report.getByRole('button', { name: 'Close dialog' })).toBeVisible()
    expect(await report.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
})
