import { expect, test, type Page } from '@playwright/test'
import { minimumViewport } from './fixtures/desktop-viewport'
import { mockIdleWorkspace } from './fixtures/account'

const password = 'integration-test-only'
const invite = 'i'.repeat(43)
const reader = { id: 'one', username: 'reader', nickname: '读者', role: 'member' }
const browserSession = 'f'.repeat(64)
const sessionKey = 'aye.account.session'

async function loginReader(page: Page) {
    await page.goto('/')
    await page.getByRole('button', { name: '账号登录' }).click()
    await page.getByLabel('用户名', { exact: true }).fill('reader')
    await page.getByLabel('密码', { exact: true }).fill(password)
    await page.getByRole('button', { name: '登录工作台' }).click()
    await expect(page.getByRole('button', { name: '我的账号：读者' })).toBeVisible()
}

test.beforeEach(async ({ page }) => {
    await page.route('**/api/v1/project-todos', (route) => route.fulfill({ json: { revision: 0, projects: [] } }))
})

test(
    '同源登录重载后验证会话，仅真实操作续期，退出后继续保留本机归属',
    { tag: ['@account', '@account.auth'] },
    async ({ page }) => {
        await mockIdleWorkspace(page)
        const token = 's'.repeat(43)
        const checks: string[] = []
        const sync: string[] = []
        await page.route('**/api/v1/login', async (route) => {
            expect(route.request().headers()['x-aye-session']).toBe('cookie')
            await route.fulfill({
                headers: {
                    'Set-Cookie': `__Host-aye-session=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=2592000`,
                },
                json: { user: reader, browserSession, rolling: true },
            })
        })
        await page.route('**/api/v1/me', async (route) => {
            const headers = await route.request().allHeaders()
            expect(headers.authorization).toBe(`Aye ${browserSession}`)
            expect(headers.cookie).toContain(`__Host-aye-session=${token}`)
            checks.push(headers['x-aye-activity'] ?? 'restore')
            await route.fulfill({ json: { user: reader } })
        })
        await page.route('**/api/v1/project-todos', (route) => {
            sync.push(route.request().headers()['x-aye-activity'] ?? 'background')
            return route.fulfill({ json: { revision: 0, projects: [] } })
        })
        await page.route('**/api/v1/logout', (route) => {
            expect(route.request().headers().authorization).toBe(`Aye ${browserSession}`)
            return route.fulfill({ json: { ok: true } })
        })
        await page.clock.install()
        await loginReader(page)
        expect(
            await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, document.cookie])),
        ).not.toContain(token)
        await page.reload()
        const profile = page.getByRole('button', { name: '我的账号：读者' })
        await expect(profile).toBeVisible()
        await expect.poll(() => sync.length).toBeGreaterThan(0)
        const count = sync.length
        await page.clock.fastForward(90_000)
        await expect.poll(() => sync.length).toBeGreaterThan(count)
        await page.evaluate(() => window.dispatchEvent(new Event('keydown')))
        expect(checks).toEqual(['restore'])
        expect(new Set(sync)).toEqual(new Set(['background']))
        await page.keyboard.press('Tab')
        await expect.poll(() => checks).toEqual(['restore', 'active'])
        await profile.click()
        await page.getByRole('button', { name: '退出登录' }).click()
        await expect(page.getByText('未登录', { exact: true })).toBeVisible()
        expect(await page.evaluate((key) => localStorage.getItem(key), sessionKey)).toBeNull()
        expect(await page.evaluate(() => localStorage.getItem(`aye.account.workspace-owner:${location.origin}`))).toBe(
            reader.id,
        )
        await page.reload()
        await expect(page.getByRole('button', { name: '账号登录' })).toBeVisible()
        expect(checks).toEqual(['restore', 'active'])
    },
)

test('离线启动重连后再同步，失效会话只清理一次', { tag: ['@account', '@account.auth'] }, async ({ page }) => {
    await mockIdleWorkspace(page)
    let attempts = 0
    let synced = false
    let resume = () => {}
    const pending = new Promise<void>((resolve) => {
        resume = resolve
    })
    await page.route('**/api/v1/login', (route) =>
        route.fulfill({ json: { user: reader, browserSession, rolling: true } }),
    )
    await page.route('**/api/v1/me', async (route) => {
        attempts++
        if (attempts === 1) return route.abort('internetdisconnected')
        if (attempts === 2) {
            await pending
            return route.fulfill({ json: { user: reader } })
        }
        if (attempts === 3) {
            expect(route.request().headers()['x-aye-activity']).toBe('active')
            return route.fulfill({ json: { user: reader } })
        }
        return route.fulfill({ status: 401, json: { code: 'session_expired' } })
    })
    await loginReader(page)
    await page.route('**/api/v1/project-todos', (route) => {
        synced = true
        return route.fulfill({ json: { revision: 0, projects: [] } })
    })
    await page.reload()
    await expect.poll(() => attempts).toBe(1)
    await expect(page.getByRole('button', { name: '账号登录' })).toBeVisible()
    expect(synced).toBe(false)
    expect(await page.evaluate((key) => localStorage.getItem(key), sessionKey)).toContain(browserSession)
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect.poll(() => attempts).toBe(2)
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    resume()
    await expect(page.getByRole('button', { name: '我的账号：读者' })).toBeVisible()
    await expect.poll(() => attempts).toBe(3)
    await expect.poll(() => synced).toBe(true)
    await page.reload()
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), sessionKey)).toBeNull()
    await page.getByRole('button', { name: '账号登录' }).click()
    await expect(page.getByText('会话已失效，请重新登录。')).toBeVisible()
    await page.reload()
    await expect(page.getByRole('button', { name: '账号登录' })).toBeVisible()
    expect(attempts).toBe(4)
})

test(
    '一个标签页退出时，另一个标签页等待撤销完成再登录',
    { tag: ['@account', '@account.auth'] },
    async ({ page, context }) => {
        const second = await context.newPage()
        const events: string[] = []
        const replacement = 'b'.repeat(64)
        let finishLogout = () => {}
        const pending = new Promise<void>((resolve) => {
            finishLogout = resolve
        })
        await page.route('**/api/v1/login', (route) =>
            route.fulfill({ json: { user: reader, browserSession, rolling: true } }),
        )
        await page.route('**/api/v1/logout', async (route) => {
            events.push('logout')
            await pending
            events.push('revoked')
            await route.fulfill({ json: { ok: true } })
        })
        await second.route('**/api/v1/login', (route) => {
            events.push('login')
            return route.fulfill({ json: { user: reader, browserSession: replacement, rolling: true } })
        })
        await loginReader(page)
        await page.getByRole('button', { name: '我的账号：读者' }).click()
        await page.getByRole('button', { name: '退出登录' }).click()
        await expect.poll(() => events).toEqual(['logout'])
        const login = loginReader(second)
        await expect
            .poll(() =>
                page.evaluate(
                    async (key) => (await navigator.locks.query()).pending?.some((lock) => lock.name === key),
                    sessionKey,
                ),
            )
            .toBe(true)
        finishLogout()
        await login
        expect(events).toEqual(['logout', 'revoked', 'login'])
        expect(await page.evaluate((key) => localStorage.getItem(key), sessionKey)).toContain(replacement)
    },
)

test(
    '桌面仅向原服务发送加密凭据，切换服务后忽略迟到的验证结果',
    { tag: ['@account', '@account.auth', '@account.service'] },
    async ({ page }) => {
        const origin = 'https://aye.example.test'
        const protectedToken = [49, 82, 28, 50]
        const operations: string[] = []
        let resume = () => {}
        const pending = new Promise<void>((resolve) => {
            resume = resolve
        })
        await page.exposeFunction(
            'accountRequest',
            async (request: { operation: string; origin: string; protectedToken?: number[] }) => {
                expect(request.origin).toBe(origin)
                operations.push(request.operation)
                if (request.operation === 'login')
                    return { status: 200, data: { user: reader, protectedToken, rolling: true } }
                expect(request.protectedToken).toEqual(protectedToken)
                if (request.operation === 'me') {
                    await pending
                    return { status: 200, data: { user: reader } }
                }
                if (request.operation === 'logout') return { status: 200, data: { ok: true } }
                return { status: 503, data: {} }
            },
        )
        await page.addInitScript((origin) => {
            if (!localStorage.getItem('aye.account.service-origin'))
                localStorage.setItem('aye.account.service-origin', origin)
            Object.assign(window, {
                isTauri: true,
                __TAURI_INTERNALS__: {
                    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
                    transformCallback: () => 1,
                    invoke: async (command: string, args: { request: unknown }) => {
                        if (command === 'request_aye_account')
                            return Reflect.get(window, 'accountRequest')(args.request)
                        return command === 'plugin:event|listen' ? 1 : false
                    },
                },
            })
        }, origin)
        await loginReader(page)
        expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), sessionKey)).toEqual({
            origin,
            protectedToken,
        })
        await page.reload()
        await expect.poll(() => operations).toContain('me')
        await page
            .getByRole('navigation', { name: '一级导航' })
            .getByRole('button', { name: '设置', exact: true })
            .click()
        await page.getByLabel('服务地址', { exact: true }).fill('https://new.example.test')
        await page.getByRole('button', { name: '保存地址' }).click()
        await expect.poll(() => operations).toContain('logout')
        resume()
        await page
            .getByRole('navigation', { name: '一级导航' })
            .getByRole('button', { name: '工作台', exact: true })
            .click()
        await expect(page.getByRole('button', { name: '账号登录' })).toBeVisible()
        expect(await page.evaluate((key) => localStorage.getItem(key), sessionKey)).toBeNull()
        await page.reload()
        await expect(page.getByRole('button', { name: '账号登录' })).toBeVisible()
        expect(operations.filter((op) => op === 'me')).toHaveLength(1)
    },
)

test('桌面开发代理忽略网页会话，只恢复原生登录', { tag: ['@account', '@account.auth'] }, async ({ page, baseURL }) => {
    test.skip(process.env.AYE_E2E_DEV !== '1', '只有开发版桌面提供同源代理')
    const operations: string[] = []
    const protectedToken = [16, 20, 39]
    await page.exposeFunction(
        'nativeAccount',
        (request: { operation: string; origin: string; protectedToken?: number[] }) => {
            expect(request.origin).toBe(baseURL)
            operations.push(request.operation)
            if (request.operation === 'login')
                return { status: 200, data: { user: reader, protectedToken, rolling: true } }
            if (request.operation === 'me') {
                expect(request.protectedToken).toEqual(protectedToken)
                return { status: 200, data: { user: reader } }
            }
            return { status: 503, data: {} }
        },
    )
    await page.addInitScript(
        ({ sessionKey, browserSession }) => {
            if (!localStorage.getItem(sessionKey)) {
                localStorage.setItem(sessionKey, JSON.stringify({ origin: location.origin, browserSession }))
            }
            Object.assign(window, {
                isTauri: true,
                __TAURI_INTERNALS__: {
                    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
                    transformCallback: () => 1,
                    invoke: async (command: string, args: { request: unknown }) => {
                        if (command === 'request_aye_account') return Reflect.get(window, 'nativeAccount')(args.request)
                        return command === 'plugin:event|listen' ? 1 : false
                    },
                },
            })
        },
        { sessionKey, browserSession },
    )
    await mockIdleWorkspace(page)
    const browserRequests: string[] = []
    await page.route('**/api/v1/me', (route) => {
        browserRequests.push(route.request().method())
        return route.fulfill({ json: { user: reader } })
    })
    await loginReader(page)
    expect(browserRequests).toEqual([])
    expect(operations).not.toContain('me')
    expect(operations).toContain('login')
    expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), sessionKey)).toEqual({
        origin: baseURL,
        protectedToken,
    })
    await page.reload()
    await expect(page.getByRole('button', { name: '我的账号：读者' })).toBeVisible()
    expect(operations).toContain('me')
})

test(
    '窄窗口：注册码注册后可登录，普通用户看不到管理入口',
    { tag: ['@account', '@admin', '@account.auth'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.route('**/api/v1/register', async (route) => {
            expect(route.request().postDataJSON()).toEqual({ username: 'reader', password, invite })
            await route.fulfill({ json: { ok: true } })
        })
        await page.route('**/api/v1/login', (route) =>
            route.fulfill({
                json: {
                    token: 's'.repeat(43),
                    user: { id: 'one', username: 'reader', nickname: '读者', role: 'member' },
                },
            }),
        )
        const adminRequests: string[] = []
        page.on('request', (request) => {
            const url = new URL(request.url())
            if (url.pathname.startsWith('/api/v1/admin/')) adminRequests.push(url.pathname)
        })
        await page.goto('/')
        const admin = page.getByRole('button', { name: '管理中心', exact: true })
        await expect(admin).toHaveCount(0)
        await page.getByRole('button', { name: '账号登录' }).click()
        const dialog = page.getByRole('dialog', { name: 'Aye App', exact: true })
        await expect(dialog).toBeVisible()
        await expect(dialog).not.toHaveAttribute('aria-describedby')
        const mode = dialog.getByRole('radio', { name: '登录', exact: true })
        await expect(mode).toHaveCSS('opacity', '0')
        await expect(dialog.getByLabel('用户名', { exact: true }).locator('..')).toHaveCSS('display', 'grid')
        await mode.focus()
        await page.keyboard.press('ArrowRight')
        await expect(dialog.getByRole('radio', { name: '注册码注册' })).toBeChecked()
        await page.getByLabel('用户名', { exact: true }).fill('reader')
        await page.getByLabel('密码', { exact: true }).fill(password)
        await page.getByLabel('注册码', { exact: true }).fill(invite)
        await page.getByRole('button', { name: '创建账号' }).click()
        await expect(page.getByRole('status').filter({ hasText: '注册成功' })).toBeVisible()
        await page.getByLabel('密码', { exact: true }).fill(password)
        await page.getByRole('button', { name: '登录工作台' }).click()
        const profile = page.getByRole('button', { name: '我的账号' })
        await expect(profile).toBeVisible()
        await expect(profile).toHaveCSS('outline-style', 'none')
        await expect(admin).toHaveCount(0)
        await profile.press('Tab')
        await page.keyboard.press('Shift+Tab')
        await expect(profile).toBeFocused()
        await expect(profile).toHaveCSS('outline-color', 'rgba(0, 0, 0, 0)')
        await expect(profile.getByText('读者', { exact: true })).toHaveCSS('text-decoration-line', 'underline')
        await page.keyboard.press('Enter')
        await expect(page.getByRole('heading', { name: '账号', exact: true })).toBeVisible()
        await expect(admin).toHaveCount(0)
        expect(adminRequests).toEqual([])
        expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain('s'.repeat(43))
        await page.reload()
        await expect(page.getByRole('button', { name: '账号登录' })).toBeVisible()
    },
)

test(
    '管理员看到管理入口，401 后回到登录且不保留管理内容',
    { tag: ['@account', '@admin', '@account.auth'] },
    async ({ page }) => {
        const token = 'a'.repeat(43)
        await page.route('**/api/v1/login', (route) =>
            route.fulfill({
                json: { token, user: { id: 'two', username: 'owner', nickname: '管理员', role: 'admin' } },
            }),
        )
        await page.route('**/api/v1/admin/users?**', (route) => {
            expect(route.request().headers().authorization).toBe(`Bearer ${token}`)
            return route.fulfill({ json: { items: [], more: false } })
        })
        await page.route('**/api/v1/admin/invites?**', (route) =>
            route.fulfill({ status: 401, json: { error: '登录已失效' } }),
        )
        await page.goto('/')
        await page.getByRole('button', { name: '账号登录' }).click()
        await page.getByLabel('用户名', { exact: true }).fill('owner')
        await page.getByLabel('密码', { exact: true }).fill(password)
        await page.getByRole('button', { name: '登录工作台' }).click()
        const admin = page.getByRole('button', { name: '管理中心', exact: true })
        await admin.click()
        await page.getByRole('button', { name: '用户管理', exact: true }).click()
        await expect(page.getByText('没有匹配的记录')).toBeVisible()
        const navigation = page.getByRole('navigation', { name: '管理中心二级导航' })
        await navigation.getByRole('button', { name: '注册码', exact: true }).click()
        await expect(page.getByRole('dialog', { name: 'Aye App', exact: true })).toBeVisible()
        await expect(
            page
                .getByRole('dialog', { name: 'Aye App', exact: true })
                .getByRole('status')
                .filter({ hasText: '会话已失效' }),
        ).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(admin).toHaveCount(0)
        await expect(navigation).toHaveCount(0)
        await expect(page.getByRole('region', { name: '首页', exact: true })).toBeFocused()
    },
)

test('管理员确认编辑后刷新列表，注册码仅在生成后显示一次', { tag: ['@admin', '@admin.users'] }, async ({ page }) => {
    const id = '00000000-0000-4000-8000-000000000001'
    let nickname = '读者'
    await page.route('**/api/v1/login', (route) =>
        route.fulfill({
            json: {
                token: 'a'.repeat(43),
                user: { id: 'admin', username: 'owner', nickname: '管理员', role: 'admin' },
            },
        }),
    )
    await page.route('**/api/v1/admin/users?**', (route) =>
        route.fulfill({
            json: { more: false, items: [{ id, username: 'reader', nickname, role: 'member', enabled: 1, note: '' }] },
        }),
    )
    await page.route('**/api/v1/admin/update-user', (route) => {
        const body = route.request().postDataJSON()
        expect(body).toEqual({ id, action: 'edit', nickname: '工作台读者', note: '试用' })
        nickname = body.nickname
        return route.fulfill({ json: { ok: true } })
    })
    await page.route('**/api/v1/admin/invites?**', (route) => route.fulfill({ json: { more: false, items: [] } }))
    await page.route('**/api/v1/admin/invites', (route) => {
        expect(route.request().postDataJSON()).toEqual({ batch: '试用', days: 7, count: 1 })
        return route.fulfill({ json: { codes: [invite] } })
    })
    await page.goto('/')
    await page.getByRole('button', { name: '账号登录' }).click()
    await page.getByLabel('用户名', { exact: true }).fill('owner')
    await page.getByLabel('密码', { exact: true }).fill(password)
    await page.getByRole('button', { name: '登录工作台' }).click()
    await page.getByRole('button', { name: '管理中心', exact: true }).click()
    const navigation = page.getByRole('navigation', { name: '管理中心二级导航' })
    const users = navigation.getByRole('button', { name: '用户管理', exact: true })
    const invites = navigation.getByRole('button', { name: '注册码', exact: true })
    await users.click()
    await expect(users).toHaveAttribute('aria-current', 'page')
    await page.getByRole('button', { name: '编辑', exact: true }).click()
    await page.getByLabel('昵称', { exact: true }).fill('工作台读者')
    await page.getByLabel('管理员备注').fill('试用')
    await page.getByRole('button', { name: '确认编辑用户' }).click()
    await expect(page.getByRole('cell', { name: '工作台读者' })).toBeVisible()
    await expect(page.getByRole('searchbox', { name: '搜索用户名、昵称或批次' })).toBeFocused()
    await invites.click()
    await page.getByRole('button', { name: '生成注册码' }).click()
    const batch = page.getByLabel('新注册码批次')
    await expect(batch).toBeFocused()
    await batch.fill('试用')
    await page.getByRole('button', { name: '确认生成' }).click()
    const result = page.getByRole('dialog', { name: '注册码已生成' })
    const generatedCode = result.getByText(invite, { exact: true })
    await expect(generatedCode).toBeVisible()
    await expect(generatedCode).toHaveCSS('font-family', /Zhijian Rounded SC/)
    await expect(generatedCode).toHaveCSS('font-weight', '400')
    await expect(result.getByRole('group', { name: '新生成的注册码' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(result).toBeVisible()
    await result.getByRole('button', { name: '已保存' }).click()
    await expect(page.getByRole('button', { name: '生成注册码' })).toBeFocused()
    await users.click()
    await invites.click()
    await expect(page.getByText(invite, { exact: true })).toHaveCount(0)
})

test('切换用户管理和注册码时标题与表格在宽窄窗口保持对齐', { tag: ['@admin', '@admin.users'] }, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.route('**/api/v1/login', (route) =>
        route.fulfill({
            json: {
                token: 'a'.repeat(43),
                user: { id: 'admin', username: 'owner', nickname: '管理员', role: 'admin' },
            },
        }),
    )
    await page.route('**/api/v1/admin/users?**', (route) =>
        route.fulfill({
            json: {
                more: false,
                items: [{ id: 'reader', username: 'reader', nickname: '读者', role: 'member', enabled: 1 }],
            },
        }),
    )
    await page.route('**/api/v1/admin/invites?**', (route) =>
        route.fulfill({
            json: { more: false, items: [{ id: 'invite', suffix: 'ABCD', batch: '试用', status: 'available' }] },
        }),
    )
    await page.goto('/')
    await page.getByRole('button', { name: '账号登录' }).click()
    await page.getByLabel('用户名', { exact: true }).fill('owner')
    await page.getByLabel('密码', { exact: true }).fill(password)
    await page.getByRole('button', { name: '登录工作台' }).click()
    const admin = page.getByRole('button', { name: '管理中心', exact: true })
    await admin.click()
    await page.getByRole('button', { name: '用户管理', exact: true }).click()
    await expect(page.getByRole('table', { name: '用户管理列表' })).toBeVisible()
    await page.evaluate(() => document.fonts.ready)

    for (const width of [1440, minimumViewport.width]) {
        await page.setViewportSize({ width, height: minimumViewport.height })
        const narrow = width === minimumViewport.width
        if (narrow) {
            await page.getByRole('button', { name: '收起侧栏' }).press('Enter')
            await expect(page.getByRole('button', { name: '展开侧栏' })).toBeVisible()
        }
        const navigation = page.getByRole('navigation', { name: narrow ? '管理中心' : '管理中心二级导航', exact: true })
        async function positions(name: string) {
            if (narrow) await admin.press('ArrowRight')
            await navigation.getByRole('button', { name, exact: true }).press('Enter')
            const region = page.getByRole('region', { name, exact: true })
            await expect(region.getByRole('table', { name: `${name}列表` })).toBeVisible()
            const create = region.getByRole('button', { name: '生成注册码' })
            if (name === '注册码') await expect(create).toBeVisible()
            else await expect(create).toHaveCount(0)
            return region.evaluate((el) => {
                const top = el.getBoundingClientRect().top
                return ['h1', '.heading-description', 'form[role="search"]', 'table'].map(
                    (selector) => el.querySelector(selector)!.getBoundingClientRect().top - top,
                )
            })
        }
        const users = await positions('用户管理')
        const invites = await positions('注册码')
        invites.forEach((top, index) => expect(top).toBeCloseTo(users[index], 1))
        expect(await positions('用户管理')).toEqual(users)
    }
})

test('管理菜单只显示可用功能，分页使用服务返回的下一页状态', { tag: ['@admin', '@admin.users'] }, async ({ page }) => {
    await page.route('**/api/v1/login', (route) =>
        route.fulfill({
            json: {
                token: 'a'.repeat(43),
                user: { id: 'admin', username: 'owner', nickname: '管理员', role: 'admin' },
            },
        }),
    )
    const requests: string[] = []
    let releasePage = () => {}
    const pendingPage = new Promise<void>((resolve) => {
        releasePage = resolve
    })
    await page.route('**/api/v1/admin/**', async (route) => {
        const url = new URL(route.request().url())
        requests.push(url.pathname + url.search)
        const current = Number(url.searchParams.get('page'))
        if (current === 2) await pendingPage
        await route.fulfill({
            json: {
                items: [
                    {
                        id: current,
                        username: 'reader',
                        nickname: current === 1 ? '第一位用户' : '第二位用户',
                        enabled: 1,
                    },
                ],
                more: current === 1,
            },
        })
    })
    await page.goto('/')
    await page.getByRole('button', { name: '账号登录' }).click()
    await page.getByLabel('用户名', { exact: true }).fill('owner')
    await page.getByLabel('密码', { exact: true }).fill(password)
    await page.getByRole('button', { name: '登录工作台' }).click()
    await page.getByRole('button', { name: '管理中心', exact: true }).click()
    // 下文断言请求顺序。减少动效时点击不等待动画，先等概览请求发出再切到用户管理。
    await expect.poll(() => requests).toContain('/api/v1/admin/overview')
    const nav = page.getByRole('navigation', { name: '管理中心二级导航' })
    await nav.getByRole('button', { name: '用户管理' }).click()
    await expect(nav.getByRole('list', { name: '账号与访问' }).getByRole('button')).toHaveText([
        '用户管理',
        '注册码',
        '会话管理',
    ])
    await expect(nav.getByRole('list', { name: '工作台与日志' }).getByRole('button')).toHaveText([
        '工作台与会话',
        '服务与同步',
        '操作日志',
    ])
    await expect(nav.getByRole('button')).toHaveCount(7)
    const filters = page.getByRole('search', { name: '筛选用户管理' })
    const searchbox = filters.getByRole('searchbox', { name: '搜索用户名、昵称或批次' })
    const view = filters.getByRole('button', { name: '搜索' })
    const reset = filters.getByRole('button', { name: '重置' })
    await expect(filters.getByRole('button')).toHaveText(['搜索', '重置', '更多筛选'])
    await expect(searchbox).toHaveAttribute('placeholder', '搜索用户名、昵称或批次')
    await expect(searchbox).toHaveAttribute('maxlength', '80')
    await expect(filters.getByText('搜索用户名、昵称或批次', { exact: true })).toHaveCount(0)
    const toolbar = await filters.evaluate((element) => {
        const field = element.querySelector('label')!.getBoundingClientRect()
        const buttons = element.querySelectorAll('button')
        return {
            fieldWidth: field.width,
            lastRight: buttons[2].getBoundingClientRect().right,
            toolbarRight: element.getBoundingClientRect().right,
        }
    })
    expect(toolbar.fieldWidth).toBeLessThanOrEqual(192)
    expect(toolbar.lastRight).toBeCloseTo(toolbar.toolbarRight)
    const pagination = page.getByRole('navigation', { name: '用户管理分页' })
    const first = pagination.getByRole('button', { name: '第 1 页' })
    const second = pagination.getByRole('button', { name: '第 2 页' })
    const previous = pagination.getByRole('button', { name: '上一页' })
    const next = pagination.getByRole('button', { name: '下一页' })
    await expect(page.getByRole('cell', { name: '第一位用户' })).toBeVisible()
    await expect(previous).toBeDisabled()
    await expect(previous).toHaveClass(/\bicon-button-sm\b/)
    await expect(first).toHaveClass(/\bis-sm\b/)
    await expect(first).toHaveAttribute('aria-current', 'page')
    await expect(second).toBeEnabled()
    await second.press('Enter')
    await expect(page.getByText('正在读取…', { exact: true })).toBeVisible()
    await expect(second).toBeFocused()
    await expect(first).toBeDisabled()
    await second.press('Enter')
    releasePage()
    await expect(page.getByRole('cell', { name: '第二位用户' })).toBeVisible()
    await expect(next).toBeDisabled()
    await expect(second).toHaveAttribute('aria-current', 'page')
    await expect(pagination.getByRole('button', { name: '第 3 页' })).toHaveCount(0)
    await expect(pagination.getByRole('status')).toHaveText('第 2 页')
    await searchbox.fill(' reader ')
    await view.click()
    await expect(page.getByRole('cell', { name: '第一位用户' })).toBeVisible()
    await expect(first).toHaveAttribute('aria-current', 'page')
    await second.press('Enter')
    await expect(page.getByRole('cell', { name: '第二位用户' })).toBeVisible()
    await searchbox.fill('未提交的关键词')
    await searchbox.press('Tab')
    await expect(filters.getByRole('combobox', { name: '状态' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(view).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(reset).toBeFocused()
    await reset.press('Enter')
    await expect(reset).toBeFocused()
    await expect(searchbox).toHaveValue('')
    await expect(page.getByRole('cell', { name: '第一位用户' })).toBeVisible()
    await expect(first).toHaveAttribute('aria-current', 'page')
    expect(requests).toEqual([
        '/api/v1/admin/overview',
        '/api/v1/admin/users?page=1&search=',
        '/api/v1/admin/users?page=2&search=',
        '/api/v1/admin/users?page=1&search=reader',
        '/api/v1/admin/users?page=2&search=reader',
        '/api/v1/admin/users?page=1&search=',
    ])
})

test('窄窗口：收起侧栏时可用键盘访问工作台与会话和操作日志', { tag: '@admin' }, async ({ page }) => {
    await page.setViewportSize(minimumViewport)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.route('**/api/v1/login', (route) =>
        route.fulfill({
            json: {
                token: 'a'.repeat(43),
                user: { id: 'admin', username: 'owner', nickname: '管理员', role: 'admin' },
            },
        }),
    )
    await page.route('**/api/v1/admin/workspaces?**', (route) =>
        route.fulfill({
            json: {
                more: false,
                items: [
                    {
                        id: 'workspace',
                        username: 'very-long-workbench-account-name',
                        created_at: '2026-12-06T08:00:00.000Z',
                        sessions: 1,
                        client_version: '0.1.2',
                    },
                ],
            },
        }),
    )
    await page.route('**/api/v1/admin/audit?**', (route) =>
        route.fulfill({
            json: {
                more: false,
                items: [
                    {
                        id: 1,
                        username: 'owner',
                        action: 'invite.revoke',
                        target: '00000000-0000-4000-8000-000000000001',
                        created_at: '2026-12-06T08:00:00.000Z',
                    },
                ],
            },
        }),
    )
    await page.goto('/')
    await page.getByRole('button', { name: '账号登录' }).click()
    await page.getByLabel('用户名', { exact: true }).fill('owner')
    await page.getByLabel('密码', { exact: true }).fill(password)
    await page.getByRole('button', { name: '登录工作台' }).click()
    await page.getByRole('button', { name: '收起侧栏' }).click()
    await expect(page.getByRole('button', { name: '展开侧栏' })).toBeVisible()
    const admin = page.getByRole('button', { name: '管理中心', exact: true })
    const flyout = page.getByRole('navigation', { name: '管理中心', exact: true })
    await admin.press('ArrowRight')
    await expect(flyout.getByRole('button', { name: '管理概览' })).toBeFocused()
    await flyout.getByRole('button', { name: '工作台与会话' }).press('Enter')
    await expect(page.getByRole('region', { name: '工作台与会话', exact: true })).toBeFocused()
    await expect(page.getByText('不读取个人内容', { exact: false })).toBeVisible()
    const filters = page.getByRole('search', { name: '筛选工作台与会话' })
    await expect(filters.getByRole('searchbox')).toHaveAttribute('placeholder', '搜索所有者用户名')
    await expect(filters.getByRole('button', { name: '重置' })).toBeInViewport()
    expect(await filters.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    const tableScroller = page.getByRole('region', { name: '工作台与会话列表，可横向滚动' })
    await expect(tableScroller.getByRole('cell', { name: 'very-long-workbench-account-name' })).toBeVisible()
    // 在局部容器内制造不足一行表头的空间，单独检查表格能否滚动。
    await tableScroller.evaluate((element) => {
        element.style.maxInlineSize = '210px'
    })
    const layout = await tableScroller.evaluate((el) => ({
        pageWidth: document.documentElement.scrollWidth,
        spills: el.scrollWidth > el.clientWidth,
    }))
    expect(layout.pageWidth).toBe(minimumViewport.width)
    expect(layout.spills).toBe(true)
    await admin.press('ArrowRight')
    await flyout.getByRole('button', { name: '操作日志' }).press('Enter')
    await expect(page.getByRole('region', { name: '操作日志', exact: true })).toBeFocused()
    await expect(page.getByRole('searchbox', { name: '搜索操作者用户名' })).toBeVisible()
    await expect(
        page.getByRole('table', { name: '操作日志列表' }).getByRole('cell', { name: '撤销注册码' }),
    ).toBeVisible()
    await expect(page.getByRole('button', { name: '生成注册码' })).toHaveCount(0)
})

test('操作日志可按类型与操作者一起搜索，翻页保留条件，重置恢复全部类型', { tag: '@admin' }, async ({ page }) => {
    const user = { id: 'admin', username: 'owner', nickname: '管理员', role: 'admin' }
    await page.route('**/api/v1/login', (route) => route.fulfill({ json: { token: 'a'.repeat(43), user } }))
    await page.route('**/api/v1/admin/users?**', (route) => route.fulfill({ json: { items: [], more: false } }))
    const requests: string[] = []
    const actions = ['auth.login', 'invite.create', 'invite.redeem']
    let supportsFiltering = true
    await page.route('**/api/v1/admin/audit?**', (route) => {
        const { search, searchParams } = new URL(route.request().url())
        requests.push(search)
        const action = searchParams.get('action')
        const current = searchParams.get('page')
        const items = (supportsFiltering && action ? [action] : actions).map((name, index) => ({
            id: index + 1,
            action: name,
            username: current === '2' ? 'reader2' : 'reader',
            target: 'record-id',
            created_at: '2026-12-06T08:00:00.000Z',
        }))
        return route.fulfill({
            json: { items, more: current === '1', appliedAction: supportsFiltering ? action : undefined },
        })
    })
    await page.goto('/')
    await page.getByRole('button', { name: '账号登录' }).click()
    await page.getByLabel('用户名', { exact: true }).fill('owner')
    await page.getByLabel('密码', { exact: true }).fill(password)
    await page.getByRole('button', { name: '登录工作台' }).click()
    await page.getByRole('button', { name: '管理中心', exact: true }).click()
    await page.getByRole('navigation', { name: '管理中心二级导航' }).getByRole('button', { name: '操作日志' }).click()
    const table = page.getByRole('table', { name: '操作日志列表' })
    await expect(table.getByRole('cell', { name: '登录成功' })).toBeVisible()
    await expect(table.getByRole('cell', { name: '创建注册码' })).toBeVisible()
    const filters = page.getByRole('search', { name: '筛选操作日志' })
    const keyword = filters.getByRole('searchbox')
    const type = filters.getByRole('combobox', { name: '日志类型' })
    await expect(type).toHaveValue('')
    await keyword.fill('reader')
    await type.selectOption('invite.redeem')
    await filters.getByRole('button', { name: '搜索' }).press('Enter')
    await expect(table.getByRole('cell', { name: '登录成功' })).toHaveCount(0)
    await expect(table.getByRole('cell', { name: '使用注册码' })).toBeVisible()
    await page.getByRole('navigation', { name: '操作日志分页' }).getByRole('button', { name: '下一页' }).press('Enter')
    await expect(table.getByRole('cell', { name: 'reader2' })).toBeVisible()
    await filters.getByRole('button', { name: '重置' }).press('Enter')
    await expect(type).toHaveValue('')
    await expect(keyword).toHaveValue('')
    await expect(table.getByRole('cell', { name: '登录成功' })).toBeVisible()
    expect(requests).toEqual([
        '?page=1&search=',
        '?page=1&search=reader&action=invite.redeem',
        '?page=2&search=reader&action=invite.redeem',
        '?page=1&search=',
    ])
    supportsFiltering = false
    await type.selectOption('invite.redeem')
    await filters.getByRole('button', { name: '搜索' }).press('Enter')
    await expect(page.getByRole('alert')).toContainText('当前账号服务不支持日志类型筛选')
    await expect(table).toHaveCount(0)
    await filters.getByRole('button', { name: '重置' }).press('Enter')
    await expect(table.getByRole('cell', { name: '登录成功' })).toBeVisible()
})

test(
    '资料弹窗支持取消、重试、保存及恢复默认头像，工作台只显示已保存资料',
    { tag: ['@account', '@account.profile'] },
    async ({ page }) => {
        const user = { id: 'member', username: 'reader', nickname: '读者', role: 'member', avatar: null }
        await page.route('**/api/v1/login', (route) => route.fulfill({ json: { token: 's'.repeat(43), user } }))
        const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGM401EOAAPvAcwYNtoKAAAAAElFTkSuQmCC'
        let saves = 0
        let failSave = true
        const picture = { name: 'avatar.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') }
        await page.route('**/api/v1/me', (route) => {
            expect(route.request().method()).toBe('PATCH')
            const body = route.request().postDataJSON()
            expect(body.nickname).toBe('执剑读者')
            if (failSave) return route.fulfill({ status: 500, json: { error: '暂时无法保存，请重试。' } })
            if (++saves === 1) expect(body.avatarRgb).toHaveLength(36864)
            else expect(body.avatarRgb).toBeNull()
            return route.fulfill({
                json: {
                    user: {
                        ...user,
                        nickname: body.nickname,
                        avatar: body.avatarRgb ? `data:image/png;base64,${png}` : null,
                    },
                },
            })
        })
        await page.setViewportSize(minimumViewport)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        const rail = page.getByRole('navigation', { name: '一级导航', exact: true })
        await rail.getByRole('button', { name: '设置' }).click()
        await page.getByRole('button', { name: '账号', exact: true }).click()
        const card = page.getByRole('region', { name: '登录信息' })
        await expect(card.getByText('未登录', { exact: true })).toBeVisible()
        await card.getByRole('button', { name: '账号登录' }).click()
        await page.getByLabel('用户名', { exact: true }).fill('reader')
        await page.getByLabel('密码', { exact: true }).fill(password)
        await page.getByRole('button', { name: '登录工作台' }).click()
        const edit = card.getByRole('button', { name: '修改资料' })
        const dialog = page.getByRole('dialog', { name: '修改资料' })
        const name = dialog.getByLabel('显示名称')
        const avatar = dialog.getByLabel('更换头像', { exact: true })
        const save = dialog.getByRole('button', { name: '保存资料' })
        await expect(card.getByText('已登录', { exact: true })).toBeVisible()
        const initialAvatar = await card.locator('img').getAttribute('src')
        await edit.press('Enter')
        await expect(name).toBeFocused()
        await name.fill('不保存这个名字')
        await avatar.setInputFiles(picture)
        await expect(dialog.getByRole('img', { name: '头像预览' })).toHaveAttribute('src', /^data:image\/png;base64,/)
        await expect(card.locator('img')).toHaveAttribute('src', initialAvatar!)
        await page.keyboard.press('Escape')
        await expect(dialog).toBeHidden()
        await expect(edit).toBeFocused()
        await edit.click()
        await expect(name).toHaveValue('读者')
        await expect(save).toBeDisabled()
        await expect(dialog.getByRole('img', { name: '头像预览' })).toHaveAttribute('src', initialAvatar!)
        await name.fill('执剑读者')
        await avatar.setInputFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') })
        await expect(avatar).toHaveAttribute('aria-invalid', 'true')
        await expect(save).toBeDisabled()
        await avatar.setInputFiles(picture)
        await save.click()
        await expect(dialog.getByRole('alert')).toContainText('暂时无法保存')
        await expect(name).toHaveValue('执剑读者')
        failSave = false
        await save.click()
        await expect(dialog).toBeHidden()
        await expect(edit).toBeFocused()
        await expect(card.getByRole('status').filter({ hasText: '资料已保存' })).toBeVisible()
        await expect(rail.getByRole('button', { name: '管理中心', exact: true })).toHaveCount(0)
        await rail.getByRole('button', { name: '工作台', exact: true }).click()
        const profile = page.getByRole('button', { name: '我的账号：执剑读者' })
        await expect(profile.locator('img')).toHaveAttribute('src', `data:image/png;base64,${png}`)
        await page.getByRole('button', { name: '收起侧栏' }).click()
        await page.locator('.shell-header').getByRole('button', { name: '我的账号：执剑读者' }).press('Enter')
        await edit.click()
        await dialog.getByRole('button', { name: '恢复默认头像' }).click()
        await expect(dialog.getByRole('img', { name: '头像预览' })).toHaveAttribute('src', initialAvatar!)
        await save.click()
        await expect(card.locator('img')).toHaveAttribute('src', initialAvatar!)
        await expect(page.getByRole('status').filter({ hasText: '资料已保存' })).toBeVisible()
        expect(saves).toBe(2)
    },
)

test(
    '通用设置卡片随右侧内容宽度并排或堆叠，调整宽度不丢失焦点',
    { tag: ['@settings', '@settings.general'] },
    async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        const rail = page.getByRole('navigation', { name: '一级导航', exact: true })
        await rail.getByRole('button', { name: '设置', exact: true }).click()
        const editor = page.getByRole('region', { name: '服务连接' })
        const summary = page.getByRole('region', { name: '当前配置' })
        await expect(editor).toHaveClass(/surface-panel is-raised/)
        await expect(summary).toHaveClass(/surface-panel is-raised/)
        const panelFinish = (panel: typeof editor) =>
            panel.evaluate((node) => {
                const style = getComputedStyle(node)
                return [
                    style.backgroundColor,
                    style.borderColor,
                    style.boxShadow,
                    style.borderRadius,
                    style.padding,
                ].join('|')
            })
        expect(await panelFinish(editor)).toBe(await panelFinish(summary))
        const address = editor.getByLabel('服务地址')
        await address.focus()
        const wideEditor = (await editor.boundingBox())!
        const wideSummary = (await summary.boundingBox())!
        expect(wideSummary.y).toBe(wideEditor.y)
        expect(wideSummary.x).toBeGreaterThan(wideEditor.x + wideEditor.width)

        await page.setViewportSize(minimumViewport)
        await page.locator('.general-settings').evaluate((element) => {
            element.style.maxInlineSize = '640px'
        })
        const narrowEditor = (await editor.boundingBox())!
        const narrowSummary = (await summary.boundingBox())!
        expect(narrowSummary.x).toBe(narrowEditor.x)
        expect(narrowSummary.width).toBe(narrowEditor.width)
        expect(narrowSummary.y).toBeGreaterThan(narrowEditor.y + narrowEditor.height)
        expect(narrowSummary.x + narrowSummary.width).toBeLessThanOrEqual(minimumViewport.width)
        await expect(address).toBeFocused()
    },
)

test(
    '自建服务：测试不保存地址，切换只向旧服务撤销，重载保留所选地址',
    { tag: ['@account', '@settings', '@account.service', '@settings.general'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const origin = 'https://aye.example.test'
        const token = 's'.repeat(43)
        const user = { id: 'test', username: 'reader', nickname: '读者', role: 'member', avatar: null }
        const requests: string[] = []
        await page.route('**/api/v1/login', async (route) => {
            expect(route.request().headers().authorization).toBeUndefined()
            requests.push(route.request().url())
            await route.fulfill({ json: { token, user } })
        })
        await page.route('**/api/v1/logout', async (route) => {
            expect(route.request().url()).not.toContain(origin)
            expect(route.request().headers().authorization).toBe(`Bearer ${token}`)
            requests.push('old logout')
            await route.fulfill({ json: { ok: true } })
        })
        await page.route(`${origin}/api/v1/health`, (route) => {
            expect(route.request().headers().authorization).toBeUndefined()
            return route.fulfill({ json: { service: 'aye', apiVersion: 1, status: 'ready' } })
        })
        const login = async () => {
            await page.getByRole('button', { name: '账号登录' }).click()
            await page.getByLabel('用户名', { exact: true }).fill('reader')
            await page.getByLabel('密码', { exact: true }).fill(password)
            await page.getByRole('button', { name: '登录工作台' }).click()
            await expect(page.getByRole('button', { name: '我的账号：读者' })).toBeVisible()
        }
        const rail = page.getByRole('navigation', { name: '一级导航' })
        await page.goto('/')
        await login()
        await rail.getByRole('button', { name: '设置', exact: true }).press('Enter')
        const address = page.getByLabel('服务地址', { exact: true })
        const summary = page.getByRole('region', { name: '当前配置' })
        await expect(summary).toContainText(new URL(page.url()).origin)
        await address.fill('http://aye.example.test')
        await page.getByRole('button', { name: '保存地址' }).press('Enter')
        await expect(page.getByRole('alert')).toContainText('HTTPS')
        await address.fill(`${origin}/`)
        await page.getByRole('button', { name: '测试连接' }).press('Enter')
        await expect(page.getByRole('status').filter({ hasText: '已连接到 Aye v1' })).toBeVisible()
        expect(await page.evaluate(() => localStorage.getItem('aye.account.service-origin'))).toBeNull()
        await expect(summary).not.toContainText(origin)
        await page.getByRole('button', { name: '保存地址' }).press('Enter')
        await expect(address).toHaveValue(origin)
        await expect(summary).toContainText(origin)
        await expect.poll(() => requests).toContain('old logout')
        await page.reload()
        await rail.getByRole('button', { name: '设置', exact: true }).press('Enter')
        await expect(address).toHaveValue(origin)
        await expect(summary).toContainText(origin)
        await rail.getByRole('button', { name: '工作台', exact: true }).press('Enter')
        await login()
        expect(requests.at(-1)).toBe(`${origin}/api/v1/login`)
    },
)

const overview = {
    today: '2026-12-21',
    updatedAt: '2026-12-21T08:30:00Z',
    users: 128,
    sessions: 42,
    owners: 31,
    trend: Array.from({ length: 30 }, (_, i) => ({
        day: new Date(Date.UTC(2026, 10, 22 + i)).toISOString().slice(0, 10),
        logins: 10 + ((i * 7) % 19),
        registrations: i % 5,
    })),
    invites: { used: 122, available: 18, expired: 14, revoked: 6, expiring: 4 },
    versions: [{ version: '0.1.2', amount: 42 }],
    recent: ['invite.create', 'user.edit', 'invite.revoke', 'user.enable'].map((action, id) => ({
        id,
        action,
        username: 'owner',
        target: 'record-' + id,
        target_name: ['冬季内测 · …F74DE2', 'luna', '社区邀请 · …A56B21', 'dawn'][id],
        created_at: '2026-12-21 1' + (6 - id) + ':24:13',
    })),
    permissions: ['users', 'sessions', 'invites'],
    announcement: '测试公告',
    activity: {
        startedAt: '2026-12-21T02:00:00Z',
        requests: 270,
        errors: 0,
        meanMs: 85,
        loginFailures: 1,
        sync: { notes: { requests: 10, failed: 1 }, habits: { requests: 0, failed: 0 } },
        incidents: [{ at: '2026-12-21T07:00:00Z', kind: 'login', status: 401 }],
    },
}

async function enterAdmin(page: Page) {
    await page.route('**/api/v1/login', (route) =>
        route.fulfill({
            json: {
                token: 'a'.repeat(43),
                user: { id: 'admin', username: 'owner', nickname: '管理员', role: 'admin' },
                announcement: '测试公告',
            },
        }),
    )
    await page.goto('/')
    await page.getByRole('button', { name: '账号登录' }).click()
    await page.getByLabel('用户名', { exact: true }).fill('owner')
    await page.getByLabel('密码', { exact: true }).fill(password)
    await page.getByRole('button', { name: '登录工作台' }).click()
    await page.getByRole('button', { name: '关闭系统公告' }).click()
    await page.getByRole('button', { name: '管理中心', exact: true }).click()
}

test('管理概览按日期切换、下钻到期提醒，并显示服务状态', { tag: ['@admin', '@admin.overview'] }, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.route('**/api/v1/admin/overview', (route) => route.fulfill({ json: overview }))
    await page.route('**/api/v1/admin/invites?**', (route) => {
        expect(new URL(route.request().url()).searchParams.get('status')).toBe('expiring')
        return route.fulfill({ json: { filtersApplied: true, items: [], total: 0, more: false } })
    })
    await enterAdmin(page)
    const nav = page.getByRole('navigation', { name: '管理中心二级导航' })
    await expect(nav.getByRole('button', { name: '管理概览' })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('button', { name: '注册用户' })).toBeVisible()
    const chart = page.getByRole('figure', { name: '用户趋势' })
    const cursor = chart.getByRole('slider')
    await expect(cursor).toHaveAttribute('max', '6')
    await expect(cursor).toHaveAttribute('aria-valuetext', /2026-12-21 · 登录人数 23 · 新增用户 4/)
    await page.getByRole('radio', { name: '近 30 天' }).check()
    await expect(cursor).toHaveAttribute('max', '29')
    await chart.getByRole('button', { name: '新增用户' }).click()
    await expect(chart.locator('svg')).toHaveCount(0)
    await chart.getByRole('button', { name: '新增用户' }).click()
    await expect(chart.locator('svg')).toBeVisible()
    await cursor.press('Home')
    await cursor.press('ArrowRight')
    await expect(cursor).toHaveAttribute('aria-valuetext', /2026-11-23 · 登录人数 17 · 新增用户 1/)
    await cursor.press('End')
    await expect(cursor).toHaveValue('29')
    for (const [width, height] of [
        [1280, 900],
        [1200, 760],
        [1000, 640],
    ]) {
        await page.setViewportSize({ width, height })
        expect(await page.locator('.overview').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
        await expect(page.getByRole('button', { name: /72 小时内到期/ })).toBeInViewport()
    }
    await page.getByRole('button', { name: /72 小时内到期/ }).press('Enter')
    await expect(page.getByRole('combobox', { name: '状态' })).toHaveValue('expiring')
    await expect(page.getByText('没有匹配的记录')).toBeVisible()
    await nav.getByRole('button', { name: '服务与同步' }).click()
    await expect(page.getByText('90.0%')).toBeVisible()
    await expect(page.getByText('HTTP 401')).toBeVisible()
    await expect(page.getByText('测试公告', { exact: true })).toBeVisible()
})

test('概览失败可重试，批量生成校验上限并只显示一次', { tag: ['@admin.overview', '@admin.users'] }, async ({ page }) => {
    let error = true
    await page.route('**/api/v1/admin/overview', (route) =>
        route.fulfill(error ? { status: 503, json: {} } : { json: overview }),
    )
    await page.route('**/api/v1/admin/invites?**', (route) => route.fulfill({ json: { items: [], more: false } }))
    let writes = 0
    await page.route('**/api/v1/admin/invites', (route) => {
        writes++
        expect(route.request().postDataJSON()).toEqual({ count: 2, days: 90, batch: '二期' })
        return route.fulfill({ json: { codes: [invite, 'j'.repeat(43)] } })
    })
    await enterAdmin(page)
    await expect(page.getByRole('alert')).toBeVisible()
    error = false
    await page.getByRole('button', { name: '重试' }).click()
    await page.getByRole('button', { name: '生成注册码' }).click()
    const dialog = page.getByRole('dialog', { name: '生成注册码' })
    await dialog.getByLabel('新注册码批次').fill('二期')
    await dialog.getByLabel('生成数量').fill('51')
    await dialog.getByRole('button', { name: '确认生成' }).click()
    expect(writes).toBe(0)
    await dialog.getByLabel('生成数量').fill('2')
    await dialog.getByLabel('有效天数').fill('90')
    await dialog.getByRole('button', { name: '确认生成' }).click()
    await expect(page.locator('.invite-code')).toHaveCount(2)
    await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', {
            value: {
                writeText: async (value: string) => {
                    document.body.dataset.copied = value
                },
            },
        })
    })
    await page.getByRole('button', { name: '全部复制' }).click()
    await expect(page.getByRole('button', { name: '已复制' })).toBeVisible()
    expect(await page.evaluate(() => document.body.dataset.copied)).toBe([invite, 'j'.repeat(43)].join('\n'))
    await page.getByRole('button', { name: '已保存' }).click()
    await expect(page.locator('.invite-code')).toHaveCount(0)
})

test('只读用户详情与设备会话，撤销必须确认，禁止处理管理员', { tag: ['@admin', '@admin.users'] }, async ({ page }) => {
    await page.route('**/api/v1/admin/overview', (route) => route.fulfill({ json: overview }))
    const member = { id: 'one', username: 'reader', nickname: '读者', enabled: 1, role: 'member', batch: '二期' }
    await page.route('**/api/v1/admin/users?**', (route) =>
        route.fulfill({ json: { items: [member], more: false, permissions: [] } }),
    )
    await page.route('**/api/v1/admin/sessions?**', (route) => {
        const params = new URL(route.request().url()).searchParams
        expect(params.get('search')).toBe('reader')
        expect(params.get('match')).toBe('exact')
        return route.fulfill({
            json: {
                filtersApplied: true,
                items: [
                    { ...member, id: 'device', user_id: 'one', device: 'Aye' },
                    { ...member, id: 'admin', role: 'admin' },
                ],
                more: false,
                permissions: ['sessions'],
            },
        })
    })
    let sent = 0
    await page.route('**/api/v1/admin/revoke-session', (route) => {
        expect(route.request().postDataJSON()).toEqual({ userId: 'one', id: 'device' })
        sent++
        return route.fulfill({ json: { ok: true } })
    })
    await enterAdmin(page)
    await page.getByRole('button', { name: '注册用户' }).click()
    await page.getByRole('button', { name: /读者 reader/ }).click()
    await expect(page.getByRole('dialog', { name: '用户详情' })).toContainText('二期')
    await expect(page.getByRole('button', { name: '编辑', exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: '查看会话' }).click()
    const revoke = page.getByRole('button', { name: '撤销', exact: true })
    await revoke.click()
    await page.getByRole('button', { name: '取消' }).click()
    expect(sent).toBe(0)
    await revoke.click()
    await page.getByRole('button', { name: '确认撤销单个会话' }).click()
    await expect.poll(() => sent).toBe(1)
})

test(
    '批次精确下钻、日志日期校验和详情焦点恢复',
    { tag: ['@admin', '@admin.users', '@admin.overview'] },
    async ({ page }) => {
        const batch = 'A&B · 内测'
        const dates: string[][] = []
        await page.route('**/api/v1/admin/overview', (route) => route.fulfill({ json: overview }))
        await page.route('**/api/v1/admin/batches?**', (route) =>
            route.fulfill({ json: { items: [{ id: batch, batch, issued: 3, used: 2, available: 1 }], more: false } }),
        )
        await page.route('**/api/v1/admin/invites?**', (route) => {
            expect(new URL(route.request().url()).searchParams.get('batch')).toBe(batch)
            return route.fulfill({ json: { items: [], filtersApplied: true, more: false } })
        })
        await page.route('**/api/v1/admin/audit?**', (route) => {
            const params = new URL(route.request().url()).searchParams
            dates.push([params.get('from') ?? '', params.get('to') ?? ''])
            return route.fulfill({ json: { items: overview.recent, more: false, filtersApplied: true } })
        })
        await page.setViewportSize(minimumViewport)
        await enterAdmin(page)
        await page.getByRole('button', { name: '查看批次' }).click()
        const summary = page.getByRole('radio', { name: '批次汇总' })
        const codes = page.getByRole('radio', { name: '注册码明细' })
        await expect(summary).toBeChecked()
        await expect(
            page
                .getByRole('navigation', { name: '管理中心二级导航' })
                .getByRole('button', { name: '注册码', exact: true }),
        ).toHaveAttribute('aria-current', 'page')
        await page.getByRole('searchbox', { name: '搜索注册码批次' }).fill('内测')
        await page.getByRole('button', { name: '查看注册码' }).click()
        await expect(codes).toBeChecked()
        await expect(page.getByLabel('指定批次')).toHaveValue(batch)
        await expect(page.getByText('没有匹配的记录')).toBeVisible()
        await codes.press('ArrowRight')
        await expect(summary).toBeChecked()
        await expect(page.getByRole('searchbox', { name: '搜索注册码批次' })).toHaveValue('内测')
        await summary.press('ArrowLeft')
        await expect(page.getByLabel('指定批次')).toHaveValue(batch)
        await page.getByRole('button', { name: '操作日志', exact: true }).click()
        const trigger = page.getByRole('button', { name: /冬季内测/ })
        await trigger.press('Enter')
        await expect(page.getByRole('dialog', { name: '操作详情' })).toContainText('record-0')
        await page.keyboard.press('Escape')
        await expect(trigger).toBeFocused()
        await page.getByRole('button', { name: '更多筛选' }).click()
        const search = page.getByRole('button', { name: '搜索', exact: true })
        await page.getByLabel('开始日期', { exact: true }).fill('2026-12-20')
        const end = page.getByLabel('结束日期', { exact: true })
        await end.fill('2026-12-01')
        await search.click()
        await expect(page.getByText('结束日期不能早于开始日期')).toBeVisible()
        expect(dates).toEqual([['', '']])
        await end.fill('2026-12-21')
        await search.click()
        await expect.poll(() => dates.at(-1)).toEqual(['2026-12-20', '2026-12-21'])
    },
)

test(
    '更多筛选与搜索栏按列对齐，单项限宽，日期提示不拉高批次框',
    { tag: ['@admin', '@admin.users'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.route('**/api/v1/admin/overview', (route) => route.fulfill({ json: overview }))
        await page.route('**/api/v1/admin/{users,invites,audit}?**', (route) =>
            route.fulfill({ json: { items: [], filtersApplied: true, more: false } }),
        )
        await enterAdmin(page)
        const nav = page.getByRole('navigation', { name: '管理中心二级导航' })
        const form = page.getByRole('search')
        const toggle = form.getByRole('button', { name: '更多筛选' })
        for (const [name, count] of [
            ['用户管理', 3],
            ['注册码', 1],
            ['操作日志', 2],
        ] as const) {
            await nav.getByRole('button', { name, exact: true }).click()
            await toggle.press('Enter')
            await page.keyboard.press('Tab')
            await expect(form.getByLabel(name === '操作日志' ? '开始日期' : '指定批次', { exact: true })).toBeFocused()
            await page.evaluate(() => document.fonts.ready)
            async function checkAlignment() {
                const { search, select, fields, right } = await form.evaluate((el) => ({
                    search: el.querySelector('label')!.getBoundingClientRect(),
                    select: el.querySelector('select')!.getBoundingClientRect(),
                    fields: Array.from(el.querySelectorAll('.more-filters input'), (input) =>
                        input.getBoundingClientRect(),
                    ),
                    right: el.getBoundingClientRect().right,
                }))
                expect(fields).toHaveLength(count)
                expect(fields[0].left).toBeCloseTo(search.left)
                expect(fields[0].width).toBeCloseTo(search.width)
                if (count > 1) expect(fields[1].left).toBeCloseTo(select.left)
                for (const field of fields) {
                    expect(field.top).toBeCloseTo(fields[0].top)
                    expect(field.height).toBeCloseTo(select.height)
                    expect(field.width).toBeLessThanOrEqual(192)
                    expect(field.right).toBeLessThanOrEqual(right)
                }
            }
            for (const viewport of [{ width: 1280, height: 900 }, minimumViewport]) {
                await page.setViewportSize(viewport)
                await checkAlignment()
            }
            if (name === '用户管理') {
                await form.getByLabel('开始日期', { exact: true }).fill('2026-12-20')
                await form.getByLabel('结束日期', { exact: true }).fill('2026-12-01')
                await expect(form.getByText('结束日期不能早于开始日期')).toBeVisible()
                await checkAlignment()
            }
        }
    },
)

test('旧服务保留用户列表，未应用筛选时不展示错误结果', { tag: ['@admin', '@admin.users'] }, async ({ page }) => {
    await page.route('**/api/v1/admin/overview', (route) => route.fulfill({ status: 404, json: {} }))
    await page.route('**/api/v1/admin/users?**', (route) =>
        route.fulfill({ json: { items: [{ ...reader, enabled: 1 }], more: false } }),
    )
    await enterAdmin(page)
    await expect(page.getByRole('alert')).toContainText('请升级账号服务')
    await page.getByRole('button', { name: '用户管理', exact: true }).click()
    await page.getByRole('button', { name: '更多操作 · reader' }).click()
    await page.getByRole('group', { name: '更多操作 · reader' }).getByRole('button', { name: '停用' }).click()
    await expect(page.getByRole('dialog', { name: '停用用户' })).toContainText('reader')
    await page.getByRole('button', { name: '取消' }).click()
    await page.getByRole('combobox', { name: '状态' }).selectOption('disabled')
    await page.getByRole('button', { name: '搜索', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('请升级账号服务')
    await expect(page.getByRole('table')).toHaveCount(0)
})
