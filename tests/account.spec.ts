import { expect, test } from '@playwright/test'

const password = 'integration-test-only'
const invite = 'i'.repeat(43)

test('窄窗口：注册码注册后可登录，普通用户看不到管理入口', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 720 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/api/v1/register', async route => {
    expect(route.request().postDataJSON()).toEqual({ username: 'reader', password, invite })
    await route.fulfill({ json: { ok: true } })
  })
  await page.route('**/api/v1/login', route => route.fulfill({ json: {
    token: 's'.repeat(43), user: { id: 'one', username: 'reader', nickname: '读者', role: 'member' },
  } }))
  await page.goto('/')
  await page.getByRole('button', { name: '账号登录' }).click()
  const dialog = page.getByRole('dialog', { name: '工作台账号' })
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
  await expect(page.getByRole('button', { name: '我的账号' })).toBeVisible()
  await expect(page.getByRole('button', { name: '管理', exact: true })).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('button', { name: '账号登录' })).toBeVisible()
})

test('管理员看到管理入口，401 后回到登录且不保留管理内容', async ({ page }) => {
  const token = 'a'.repeat(43)
  await page.route('**/api/v1/login', route => route.fulfill({ json: { token, user: { id: 'two', username: 'owner', nickname: '管理员', role: 'admin' } } }))
  await page.route('**/api/v1/admin/users?**', route => {
    expect(route.request().headers().authorization).toBe(`Bearer ${token}`)
    return route.fulfill({ json: { items: [], more: false } })
  })
  await page.route('**/api/v1/admin/invites?**', route => route.fulfill({ status: 401, json: { error: '登录已失效' } }))
  await page.goto('/')
  await page.getByRole('button', { name: '账号登录' }).click()
  await page.getByLabel('用户名', { exact: true }).fill('owner')
  await page.getByLabel('密码', { exact: true }).fill(password)
  await page.getByRole('button', { name: '登录工作台' }).click()
  await page.getByRole('button', { name: '我的账号：管理员' }).click()
  await page.getByRole('button', { name: '管理', exact: true }).click()
  await expect(page.getByText('没有匹配的记录')).toBeVisible()
  await page.getByLabel('管理范围').selectOption('invites')
  await expect(page.getByRole('dialog', { name: '工作台账号' })).toBeVisible()
  await expect(page.getByRole('dialog', { name: '工作台账号' }).getByRole('status').filter({ hasText: '会话已失效' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: '管理', exact: true })).toHaveCount(0)
})

test('管理员确认编辑后刷新列表，注册码仅在生成后显示一次', async ({ page }) => {
  const id = '00000000-0000-4000-8000-000000000001'
  let nickname = '读者'
  await page.route('**/api/v1/login', route => route.fulfill({ json: {
    token: 'a'.repeat(43), user: { id: 'admin', username: 'owner', nickname: '管理员', role: 'admin' },
  } }))
  await page.route('**/api/v1/admin/users?**', route => route.fulfill({ json: { more: false, items: [
    { id, username: 'reader', nickname, role: 'member', enabled: 1, note: '' },
  ] } }))
  await page.route('**/api/v1/admin/update-user', route => {
    const body = route.request().postDataJSON()
    expect(body).toEqual({ id, action: 'edit', nickname: '工作台读者', note: '试用' })
    nickname = body.nickname
    return route.fulfill({ json: { ok: true } })
  })
  await page.route('**/api/v1/admin/invites?**', route => route.fulfill({ json: { more: false, items: [] } }))
  await page.route('**/api/v1/admin/invites', route => {
    expect(route.request().postDataJSON()).toEqual({ batch: '试用', days: 7, count: 1 })
    return route.fulfill({ json: { codes: [invite] } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: '账号登录' }).click()
  await page.getByLabel('用户名', { exact: true }).fill('owner')
  await page.getByLabel('密码', { exact: true }).fill(password)
  await page.getByRole('button', { name: '登录工作台' }).click()
  await page.getByRole('button', { name: '我的账号：管理员' }).click()
  await page.getByRole('button', { name: '管理', exact: true }).click()
  await page.getByRole('button', { name: '编辑', exact: true }).click()
  await page.getByLabel('昵称', { exact: true }).fill('工作台读者')
  await page.getByLabel('管理员备注').fill('试用')
  await page.getByRole('button', { name: '确认编辑用户' }).click()
  await expect(page.getByRole('cell', { name: '工作台读者' })).toBeVisible()
  await page.getByLabel('管理范围').selectOption('invites')
  await page.getByLabel('新注册码批次').fill('试用')
  await page.getByRole('button', { name: '生成注册码' }).click()
  await expect(page.getByText(invite, { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '已保存' }).click()
  await expect(page.getByText(invite, { exact: true })).toHaveCount(0)
})

test('设置资料卡保存头像和昵称，展开和收起的工作台共用同一份身份', async ({ page }) => {
  const user = { id: 'member', username: 'reader', nickname: '读者', role: 'member', avatar: null }
  await page.route('**/api/v1/login', route => route.fulfill({ json: { token: 's'.repeat(43), user } }))
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGM401EOAAPvAcwYNtoKAAAAAElFTkSuQmCC'
  let saves = 0
  await page.route('**/api/v1/me', route => {
    expect(route.request().method()).toBe('PATCH')
    const body = route.request().postDataJSON()
    expect(body.nickname).toBe('执剑读者')
    if (++saves === 1) expect(body.avatarRgb).toHaveLength(36864)
    else expect(body.avatarRgb).toBeNull()
    return route.fulfill({ json: { user: { ...user, nickname: body.nickname, avatar: body.avatarRgb ? `data:image/png;base64,${png}` : null } } })
  })
  await page.setViewportSize({ width: 420, height: 780 })
  await page.goto('/')
  const rail = page.getByRole('navigation', { name: '一级导航', exact: true })
  await rail.getByRole('button', { name: '设置' }).click()
  await page.getByRole('button', { name: '账号', exact: true }).click()
  await page.getByRole('button', { name: '账号登录' }).click()
  await page.getByLabel('用户名', { exact: true }).fill('reader')
  await page.getByLabel('密码', { exact: true }).fill(password)
  await page.getByRole('button', { name: '登录工作台' }).click()
  await page.getByLabel('显示名称').fill('执剑读者')
  await page.getByLabel('更换头像').setInputFiles({ name: 'avatar.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
  await page.getByRole('button', { name: '保存资料' }).click()
  await expect(page.getByRole('status').filter({ hasText: '资料已保存' })).toBeVisible()
  await expect(page.getByRole('button', { name: '管理', exact: true })).toHaveCount(0)
  await rail.getByRole('button', { name: '工作台', exact: true }).click()
  const profile = page.getByRole('button', { name: '我的账号：执剑读者' })
  await expect(profile.locator('img')).toHaveAttribute('src', `data:image/png;base64,${png}`)
  await page.getByRole('button', { name: '收起侧栏' }).click()
  await profile.focus()
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: '恢复默认头像' }).click()
  await page.getByRole('button', { name: '保存资料' }).click()
  await expect(page.getByRole('status').filter({ hasText: '资料已保存' })).toBeVisible()
  expect(saves).toBe(2)
})

test('自建服务：测试不保存地址，切换只向旧服务撤销，重载保留所选地址', async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 780 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const origin = 'https://aye.example.test'
  const token = 's'.repeat(43)
  const user = { id: 'test', username: 'reader', nickname: '读者', role: 'member', avatar: null }
  const requests: string[] = []
  await page.route('**/api/v1/login', async route => {
    expect(route.request().headers().authorization).toBeUndefined()
    requests.push(route.request().url())
    await route.fulfill({ json: { token, user } })
  })
  await page.route('**/api/v1/logout', async route => {
    expect(route.request().url()).not.toContain(origin)
    expect(route.request().headers().authorization).toBe(`Bearer ${token}`)
    requests.push('old logout')
    await route.fulfill({ json: { ok: true } })
  })
  await page.route(`${origin}/api/v1/health`, route => {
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
  await address.fill('http://aye.example.test')
  await page.getByRole('button', { name: '保存地址' }).press('Enter')
  await expect(page.getByRole('alert')).toContainText('HTTPS')
  await address.fill(`${origin}/`)
  await page.getByRole('button', { name: '测试连接' }).press('Enter')
  await expect(page.getByRole('status').filter({ hasText: '已连接到 Aye v1' })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('aye.account.service-origin'))).toBeNull()
  await page.getByRole('button', { name: '保存地址' }).press('Enter')
  await expect(address).toHaveValue(origin)
  await expect.poll(() => requests).toContain('old logout')
  await page.reload()
  await rail.getByRole('button', { name: '设置', exact: true }).press('Enter')
  await expect(address).toHaveValue(origin)
  await rail.getByRole('button', { name: '工作台', exact: true }).press('Enter')
  await login()
  expect(requests.at(-1)).toBe(`${origin}/api/v1/login`)
})
