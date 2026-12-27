import { expect, test } from '@playwright/test'
import { minimumViewport, standardViewport } from './fixtures/desktop-viewport'
import { signIn } from './fixtures/home'

test(
    'local fantasy copy is explicit, rejects a stale preview and binds every read to the selected space',
    { tag: ['@fantasy.sync', '@account.sync'] },
    async ({ page }, info) => {
        const origin = 'https://workspace.example.test'
        let current = 'guest',
            copied = false,
            token = 'first'
        const settings = { todos: false, habits: false, notes: false, bookmarks: false, fantasy: false, paused: false }
        const exchanges: string[] = []
        let signal: (() => void) | undefined
        let subscriptions = 0
        let latest = 3,
            applied = 0,
            taken = false
        const previewErrors = ['storage-unavailable', 'unsupported-schema', 'session-changed', 'invalid-backup']
        const submitted: string[] = []
        const leases: string[] = []
        const objects = new Map<string, { version: number; data: unknown }>()
        await page.exposeFunction(
            'testWorkspace',
            (
                command: string,
                req: {
                    since?: number
                    body?: { pull?: unknown }
                    reply?: {
                        status: string
                        request?: { action: string; choice?: string; point?: number }
                        role?: string
                        expected?: string
                    }
                    settings: Record<string, boolean>
                    origin: string
                    op: string
                    mode: string
                    operation: string
                    lease: string
                    user: string
                    kind: string
                    version: number
                    data: unknown
                    expected?: string
                },
            ) => {
                if (command === 'request_aye_account') {
                    if (req.operation === 'timelineFantasy')
                        return {
                            status: 200,
                            data: {
                                latest,
                                points: [1, 2].map((seq) => ({ seq, at: Date.now() - 86400000 * seq })),
                                devices: [{ device: '123456789', seq: 3, at: Date.now() }],
                            },
                        }
                    if (req.operation === 'watchFantasy') {
                        expect(req.since).toBe(0)
                        subscriptions++
                        return new Promise((resolve) => {
                            signal = () => resolve({ status: 200, data: { changed: true } })
                        })
                    }
                    if (req.operation === 'exchangeFantasy') {
                        expect(req.body?.pull).toEqual({ since: 0 })
                        exchanges.push(req.origin)
                        return { status: 200, data: { status: 'ready', through: 0, groups: [] } }
                    }
                    if (req.operation === 'login')
                        return {
                            status: 200,
                            data: {
                                user: { id: 'alice', username: 'alice', nickname: 'alice', role: 'member' },
                                rolling: true,
                                protectedToken: [1, 2],
                            },
                        }
                    return { status: 200, data: {} }
                }
                if (command === 'workspace_data') {
                    if (req.op === 'select') {
                        if (req.mode === 'account') {
                            expect(req.origin).toBe(origin)
                            current = req.user
                        }
                        if (req.mode === 'local') current = 'guest'
                        return {
                            id: current,
                            lease: 'lease-' + current,
                            owner: current === 'guest' ? null : JSON.stringify([origin, current]),
                            settings: { ...settings },
                        }
                    }
                    if (req.op === 'spaces')
                        return {
                            choices: [],
                            backups: [],
                            pending: 0,
                            bytes: 0,
                            tasks: 0,
                            archives: 0,
                            downloaded: 0,
                            modules: [],
                        }
                    if (req.op === 'preferences') return Object.assign(settings, req.settings)
                    const key = current + '/' + req.kind
                    if (req.op === 'readObject') return objects.get(key) ?? null
                    if (req.op === 'writeObject') {
                        objects.set(key, { version: req.version + 1, data: req.data })
                        return req.version + 1
                    }
                    if (req.op === 'board') return { revision: 0, projects: [] }
                    if (req.op === 'archive') return 0
                    return null
                }
                if (command === 'fantasy_sync') {
                    expect(req.user).toBe('alice')
                    expect(req.origin).toBe(origin)
                    expect(req.lease).toBe('lease-alice')
                    if (req.reply?.status === 'takeover') {
                        expect(req.reply.role).toBe('timer-role')
                        expect(req.reply.expected).toBe('elsewhere')
                        taken = true
                        return { updated: ['timer', 'session'] }
                    }
                    if (req.reply?.status === 'review') {
                        const request = req.reply.request!
                        if (request.action === 'list') return { device: 'abcdef', local: [{ id: 2, at: Date.now() }] }
                        if (request.action === 'apply') {
                            expect(request.choice).toBe('restore')
                            applied++
                            return { updated: ['preset'] }
                        }
                        return {
                            preview: {
                                token: 'preview',
                                total: 2,
                                conflicts: request.point ? 0 : 1,
                                restore: !!request.point,
                                latest,
                                blocked: false,
                                rows: [
                                    {
                                        kind: 'preset',
                                        id: 'flower',
                                        local: { name: '珍珠', unitCoins: 10000 },
                                        target: { name: '珍珠', unitCoins: 22000 },
                                        conflict: !request.point,
                                    },
                                    {
                                        kind: 'goal',
                                        id: 'level',
                                        local: { name: '升到 109 级' },
                                        target: null,
                                        conflict: false,
                                    },
                                ],
                            },
                        }
                    }
                    return req.reply?.status === 'start' ? { pull: { since: 0 } } : { status: 'done', since: 0 }
                }
                if (command === 'copy_fantasy_local') {
                    expect(req.user).toBe('alice')
                    expect(req.lease).toBe('lease-alice')
                    if (!req.expected && previewErrors.length) return previewErrors.shift()
                    if (req.expected) {
                        submitted.push(req.expected)
                        if (token !== req.expected) return 'data-changed'
                        if (submitted.length === 2) return 'storage-unavailable'
                        copied = true
                    }
                    return copied
                        ? null
                        : {
                              characters: 5,
                              history: 89,
                              items: 20,
                              roles: 5,
                              stock: 3,
                              goals: 6,
                              earnings: token === 'first' ? 153 : 154,
                              prices: 20,
                              warehouse: 7,
                              accounts: 2,
                              sessions: 91,
                              presets: 21,
                              active: false,
                              token,
                          }
                }
                if (command === 'list_point_cards')
                    return {
                        roles: [{ id: 'timer-role', name: '小雨' }],
                        unitCoins: 15000,
                        sessions: [],
                        remoteTimers: taken
                            ? []
                            : [
                                  {
                                      roleId: 'timer-role',
                                      device: '123456789',
                                      id: 'elsewhere',
                                      startedAt: Date.now() - 600000,
                                  },
                              ],
                    }
                if (['list_quick_items', 'list_quick_entries_for_day', 'list_earnings_month'].includes(command))
                    return []
                if (command === 'list_market_items' || command === 'list_market_prices') {
                    leases.push(req.lease)
                    return command === 'list_market_items' && copied
                        ? [{ name: '同步珍珠', category: '宝石', server: '大雁塔', currency: 'coin', iconId: '' }]
                        : []
                }
                return command === 'plugin:event|listen' ? 1 : false
            },
        )
        if (process.env.AYE_DARK_CAPTURE)
            await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'nacre'))
        await page.addInitScript((origin) => {
            localStorage.setItem('aye.account.service-origin', origin)
            localStorage.setItem('aye.fantasy.landing', 'prices')
            localStorage.setItem('aye.fantasy.marketView', JSON.stringify({ currency: 'cny' }))
            Object.assign(window, {
                isTauri: true,
                __TAURI_INTERNALS__: {
                    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
                    transformCallback: () => 1,
                    invoke: async (command: string, args: { request?: unknown } = {}) => {
                        const result = await Reflect.get(window, 'testWorkspace')(command, args.request ?? args)
                        if (typeof result === 'string' && command === 'copy_fantasy_local') throw result
                        return result
                    },
                },
            })
        }, origin)
        await page.goto('/')
        await signIn(page, 'alice')
        await expect.poll(() => current).toBe('alice')
        await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '梦幻助手' }).click()
        const dialog = page.getByRole('dialog', { name: '带入本机资料' })
        await expect(dialog).toContainText('@alice')
        const retry = dialog.getByRole('button', { name: '重试' })
        for (const error of ['无法读取本机资料', '版本不匹配', '登录状态或账号空间已变化', '未通过校验']) {
            await expect(dialog.getByRole('alert')).toContainText(error)
            await expect(dialog.getByRole('button', { name: '复制到账号空间' })).toHaveCount(0)
            await retry.press('Enter')
        }
        await expect(dialog.getByRole('alert')).toHaveCount(0)
        await expect(dialog.locator('dl div').filter({ hasText: '成长记录' })).toContainText('89')
        await expect(dialog).toContainText('153')
        for (const viewport of [standardViewport, minimumViewport]) {
            await page.setViewportSize(viewport)
            await expect(dialog).toBeInViewport({ ratio: 1 })
            expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy()
            if (process.env.AYE_FANTASY_CAPTURE)
                await page.screenshot({ path: info.outputPath('copy-' + viewport.width + '.png') })
        }
        expect(submitted).toHaveLength(0)
        token = 'second'
        await dialog.getByRole('button', { name: '复制到账号空间' }).press('Enter')
        await expect(dialog.getByRole('alert')).toContainText('资料已变化')
        expect(copied).toBe(false)
        await dialog.getByRole('button', { name: '重试' }).click()
        await expect(dialog).toContainText('154')
        await dialog.getByRole('button', { name: '复制到账号空间' }).click()
        await expect(dialog.getByRole('alert')).toContainText('未能确认复制结果')
        await retry.click()
        await expect(dialog).toContainText('154')
        expect(copied).toBe(false)
        await dialog.getByRole('button', { name: '复制到账号空间' }).click()
        await expect(dialog).toBeHidden()
        await expect(page.getByRole('heading', { name: '同步珍珠', exact: true })).toBeVisible()
        expect(submitted).toEqual(['first', 'second', 'second'])
        expect(leases.length).toBeGreaterThanOrEqual(4)
        expect(new Set(leases)).toEqual(new Set(['lease-alice']))
        await page.setViewportSize(standardViewport)
        await page.getByRole('button', { name: '我的账号：alice' }).first().click()
        const sync = page.getByRole('region', { name: '云端同步' })
        await sync.getByRole('button', { name: '同步设置' }).click()
        const toggle = sync.getByRole('switch', { name: '梦幻助手' })
        await expect(toggle).not.toBeChecked()
        await toggle.press('Space')
        const optIn = page.getByRole('dialog', { name: '开启梦幻助手同步' })
        await expect(optIn).toContainText('@alice')
        expect(exchanges).toEqual([])
        await optIn.getByRole('button', { name: '取消' }).click()
        await expect(toggle).not.toBeChecked()
        await toggle.click()
        await optIn.getByRole('button', { name: '开启同步' }).click()
        await expect(toggle).toBeChecked()
        await expect.poll(() => subscriptions).toBe(1)
        expect(exchanges).toEqual([origin])
        signal?.()
        await expect.poll(() => subscriptions).toBe(2)
        expect(exchanges).toEqual([origin, origin])
        await sync.getByRole('button', { name: '暂停同步' }).click()
        await expect(toggle).toBeDisabled()
        signal?.()
        await page.evaluate(() => window.dispatchEvent(new Event('online')))
        await page.waitForTimeout(300)
        expect(exchanges).toHaveLength(2)
        await sync.getByRole('button', { name: '恢复同步' }).click()
        await expect.poll(() => exchanges.length).toBeGreaterThan(2)
        const button = sync.getByRole('button', { name: '同步管理' })
        await button.press('Enter')
        const manager = page.getByRole('dialog', { name: '梦幻助手同步' })
        await expect(manager).toContainText('云端版本 3')
        const layouts = async (kind: string) => {
            for (const viewport of [standardViewport, minimumViewport]) {
                await page.setViewportSize(viewport)
                await expect(manager).toBeInViewport({ ratio: 1 })
                expect(await manager.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy()
                if (process.env.AYE_FANTASY_CAPTURE)
                    await page.screenshot({ path: info.outputPath(kind + '-' + viewport.width + '.png') })
            }
        }
        await layouts('timeline')
        await manager.getByText('同步设备', { exact: true }).click()
        await expect(manager).toContainText('设备 123456')
        await manager.getByRole('button', { name: '对比资料' }).click()
        await layouts('diff')
        await manager.getByRole('button', { name: '冲突时保留云端' }).click()
        latest = 4
        await manager.getByRole('button', { name: '确认应用' }).click()
        await expect(manager.getByRole('alert')).toContainText('资料已变化')
        expect(applied).toBe(0)
        await manager.getByRole('button', { name: '重新同步' }).click()
        await manager.getByText('恢复点', { exact: true }).click()
        await manager.getByRole('button', { name: '查看差异' }).nth(1).click()
        await manager.getByRole('button', { name: '恢复此版本' }).click()
        expect(applied).toBe(0)
        await manager.getByRole('button', { name: '确认应用' }).click()
        await expect.poll(() => applied).toBe(1)
        await expect(manager).toContainText('同步完成')
        await page.keyboard.press('Escape')
        await expect(manager).toBeHidden()
        await expect(button).toBeFocused()
        await page.setViewportSize(standardViewport)
        await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '梦幻助手' }).click()
        await page
            .getByRole('navigation', { name: '梦幻助手二级导航' })
            .getByRole('button', { name: '日常收益' })
            .click()
        const handover = page.getByRole('button', { name: /小雨.*接管计时|接管计时.*小雨/ })
        await handover.click()
        const modal = page.getByRole('dialog', { name: '接管计时' })
        await expect(modal).toContainText('设备 123456')
        if (process.env.AYE_FANTASY_CAPTURE) await page.screenshot({ path: info.outputPath('timer.png') })
        await modal.getByRole('button', { name: '取消' }).click()
        expect(taken).toBe(false)
        await handover.press('Enter')
        await modal.getByRole('button', { name: '接管计时' }).click()
        await expect(modal).toBeHidden()
        expect(taken).toBe(true)
        await page.getByRole('button', { name: '我的账号：alice' }).first().click()
        await sync.getByRole('button', { name: '同步设置' }).click()
        await toggle.click()
        await expect(toggle).not.toBeChecked()
        signal?.()
    },
)
