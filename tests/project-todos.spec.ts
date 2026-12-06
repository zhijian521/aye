import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'

import type { ProjectBoard, ProjectTodoCommand } from '../src/contracts/project-todos'

test('project columns support keyboard edits, retries, ordering and archive on a narrow window', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const token = 'a'.repeat(43)
  await page.route('**/api/v1/login', route => route.fulfill({
    json: { token, user: { id: 'member', username: 'reader', nickname: '读者', role: 'member' } },
  }))
  let board: ProjectBoard = { revision: 0, projects: [] }
  let failNextSave = false
  const requests: { revision: number; command: ProjectTodoCommand }[] = []
  await page.route('**/api/v1/project-todos', async route => {
    expect(route.request().headers().authorization).toBe(`Bearer ${token}`)
    if (route.request().method() === 'GET') return route.fulfill({ json: board })
    const request = route.request().postDataJSON() as (typeof requests)[number]
    requests.push(request)
    if (failNextSave) {
      failNextSave = false
      return route.abort('internetdisconnected')
    }
    const { command, revision } = request
    if (revision !== board.revision) return route.fulfill({ json: { status: 'conflict', board } })
    const project = board.projects.find(candidate => candidate.id === ('projectId' in command ? command.projectId : command.id))
    const task = project?.tasks.find(candidate => candidate.id === command.id)
    switch (command.type) {
      case 'project.create':
        board.projects.push({ id: command.id, title: command.title, archived: false, tasks: [] })
        break
      case 'project.rename':
        project!.title = command.title
        break
      case 'project.reorder': {
        const index = board.projects.indexOf(project!)
        board.projects.splice(command.index, 0, board.projects.splice(index, 1)[0])
        break
      }
      case 'project.archive':
        project!.archived = command.archived
        break
      case 'task.create':
        project!.tasks.push({ id: command.id, title: command.title, description: '', dueDate: null, completed: false })
        break
      case 'task.edit':
        Object.assign(task!, { title: command.title, description: command.description, dueDate: command.dueDate })
        break
      case 'task.complete':
        task!.completed = command.completed
        break
      case 'task.move': {
        const tasks = project!.tasks
        const index = tasks.indexOf(task!)
        tasks.splice(index + command.offset, 0, tasks.splice(index, 1)[0])
        break
      }
    }
    board.revision++
    return route.fulfill({ json: { status: 'saved', board } })
  })
  await page.goto('/')
  const rail = page.getByRole('navigation', { name: '一级导航', exact: true })
  const home = rail.getByRole('button', { name: '工作台', exact: true })
  const navigation = page.getByRole('navigation', { name: '工作台二级导航' })
  const entry = navigation.getByRole('list', { name: '日常事务' }).getByRole('button', { name: '代办清单' })
  await entry.press('Enter')
  await expect(home).toHaveAttribute('aria-current', 'location')
  await expect(entry).toHaveAttribute('aria-current', 'page')
  const workspace = page.getByRole('region', { name: '代办清单', exact: true })
  await expect(workspace.getByRole('heading', { name: '代办清单', exact: true })).toBeVisible()
  await expect(workspace.getByText('本机保存')).toBeVisible()
  await page.getByRole('button', { name: '账号登录', exact: true }).press('Enter')
  await page.getByLabel('用户名', { exact: true }).fill('reader')
  await page.getByLabel('密码', { exact: true }).fill('test-password')
  await page.getByRole('button', { name: '登录工作台' }).press('Enter')
  await expect(workspace.getByText('暂无项目', { exact: true })).toBeVisible()

  const newProject = workspace.getByRole('button', { name: '新增', exact: true })
  await expect(workspace.locator('.page-heading').getByRole('button')).toHaveCount(1)
  await expect(newProject).toHaveCSS('min-block-size', '28px')
  await expect(workspace.getByRole('radiogroup')).toHaveCount(0)
  const projectDialog = page.getByRole('dialog', { name: '新建项目' })
  for (const name of ['工作台发布', '设计交付', '文档整理']) {
    await newProject.press('Enter')
    const input = projectDialog.getByLabel('项目名称')
    await expect(input).toBeFocused()
    await input.fill(name)
    await input.press('Enter')
    await expect(projectDialog).toBeHidden()
  }
  const track = workspace.getByRole('region', { name: '项目列表' })
  const columns = track.getByRole('article')
  await expect(columns.getByRole('heading')).toHaveText(['工作台发布', '设计交付', '文档整理'])
  await expect.poll(() => track.evaluate(el => el.scrollLeft)).toBeGreaterThan(100)
  await track.hover()
  await page.mouse.wheel(-1500, 0)
  await expect.poll(() => track.evaluate(el => el.scrollLeft)).toBeLessThan(2)

  const project = track.getByRole('article', { name: '工作台发布' })
  const menuButton = project.getByRole('button', { name: '项目操作：工作台发布' })
  const menu = project.getByRole('navigation', { name: '项目操作：工作台发布' })
  await menuButton.hover()
  await expect(menu).toBeVisible()
  await menu.getByRole('button', { name: '新增任务' }).click()
  await expect(menu).toBeHidden()
  const taskInput = project.getByRole('textbox', { name: '新任务标题' })
  await expect(taskInput).toBeFocused()
  failNextSave = true
  await taskInput.fill('准备安装包')
  await taskInput.press('Enter')
  await expect(project.getByRole('alert')).toContainText('未保存')
  await expect(taskInput).toHaveValue('准备安装包')
  await taskInput.press('Enter')
  await expect(taskInput).toHaveValue('')
  expect(requests.at(-1)?.command).toEqual(requests.at(-2)?.command)
  await expect(taskInput).toBeFocused()
  await taskInput.fill('验证升级')
  await taskInput.press('Enter')
  await expect(taskInput).toHaveValue('')
  await taskInput.press('Escape')
  await expect(project.getByRole('button', { name: '添加任务' })).toBeFocused()

  const verify = project.getByRole('button', { name: '验证升级' })
  await verify.press('Enter')
  const task = page.getByRole('dialog', { name: '任务详情' })
  await task.getByRole('button', { name: '上移任务' }).press('Enter')
  await expect(task.getByRole('button', { name: '上移任务' })).toBeDisabled()
  await task.getByLabel('任务说明').fill('检查已有数据')
  await task.getByLabel('截止日期（可选）', { exact: true }).fill('2026-12-20')
  board.projects[0].tasks[0].description = '另一台设备更新的说明'
  board = { ...board, revision: board.revision + 1 }
  await task.getByRole('button', { name: '保存' }).press('Enter')
  await expect(task.getByRole('alert')).toContainText('项目板已更新')
  await expect(task.getByLabel('任务说明')).toHaveValue('检查已有数据')
  await task.locator('summary').press('Enter')
  await expect(task.getByText('另一台设备更新的说明')).toBeVisible()
  await task.getByRole('button', { name: '保存' }).press('Enter')
  await expect(task).toBeHidden()
  await expect(verify).toBeFocused()
  await expect(project.getByRole('listitem').getByRole('button')).toHaveText(['验证升级', '准备安装包'])
  await expect(project.locator('time')).toHaveText('2026-12-20')

  await project.getByRole('checkbox', { name: '完成任务：验证升级' }).press('Space')
  const done = project.locator('summary')
  await expect(done).toHaveText('已完成 1 项')
  await expect(done).toBeFocused()
  await done.press('Enter')
  await project.getByRole('checkbox', { name: '恢复任务：验证升级' }).press('Space')
  await expect(verify).toBeFocused()
  await expect(done).toHaveCount(0)

  await page.setViewportSize({ width: 1500, height: 920 })
  const handle = project.getByRole('button', { name: '拖动排序：工作台发布' })
  const rightmost = track.getByRole('article', { name: '文档整理' })
  const pointerReorder = async () => {
    const from = await handle.boundingBox()
    const to = await rightmost.boundingBox()
    if (!from || !to) throw new Error('Project columns must be visible')
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(to.x + from.width / 2, from.y + from.height / 2, { steps: 16 })
    await page.mouse.up()
  }
  failNextSave = true
  await pointerReorder()
  await expect(workspace.getByRole('alert')).toContainText('顺序未保存')
  await expect(columns.getByRole('heading')).toHaveText(['工作台发布', '设计交付', '文档整理'])
  await pointerReorder()
  await expect(columns.getByRole('heading')).toHaveText(['设计交付', '文档整理', '工作台发布'])
  await handle.press('Space')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Space')
  await expect(columns.getByRole('heading')).toHaveText(['设计交付', '工作台发布', '文档整理'])
  await expect(handle).toBeFocused()
  await menuButton.press('Enter')
  await expect(menu.getByRole('button', { name: '新增任务' })).toBeFocused()
  await menu.getByRole('button', { name: '编辑项目' }).press('Enter')
  const settings = page.getByRole('dialog', { name: '项目设置' })
  await settings.getByLabel('项目名称').fill('桌面发布')
  await settings.getByRole('button', { name: '保存' }).press('Enter')
  const renamed = track.getByRole('article', { name: '桌面发布' })
  await renamed.getByRole('button', { name: '项目操作：桌面发布' }).press('ArrowDown')
  await renamed.getByRole('button', { name: '编辑项目' }).press('Enter')
  await settings.getByRole('button', { name: '归档项目' }).press('Enter')
  await expect(renamed).toHaveCount(0)
  await workspace.getByRole('button', { name: '归档管理' }).press('Enter')
  const archiveDialog = page.getByRole('dialog', { name: '归档管理' })
  const archivedColumn = archiveDialog.getByRole('article', { name: '桌面发布' })
  await archivedColumn.getByRole('button', { name: '验证升级' }).press('Enter')
  await expect(task.getByLabel('任务说明')).toHaveValue('检查已有数据')
  await expect(task.getByRole('button', { name: '保存' })).toHaveCount(0)
  await task.getByRole('button', { name: '关闭', exact: true }).press('Enter')
  await archivedColumn.getByRole('button', { name: '恢复项目' }).press('Enter')
  await expect(archiveDialog.getByText('暂无归档项目')).toBeVisible()
  await archiveDialog.getByRole('button', { name: '关闭弹窗' }).press('Enter')

  await home.press('Enter')
  await expect(page.getByRole('region', { name: '首页', exact: true })).toBeVisible()
  await entry.press('Enter')
  await expect(renamed.getByRole('button', { name: '验证升级' })).toBeVisible()
  await expect(columns.getByRole('heading')).toHaveText(['设计交付', '桌面发布', '文档整理'])
  await page.setViewportSize({ width: 700, height: 600 })
  const size = await track.evaluate(el => ({
    board: el.clientWidth,
    column: el.querySelector('article')!.getBoundingClientRect().width,
    page: document.documentElement.scrollWidth,
    heights: Array.from(el.querySelectorAll('article'), article => article.clientHeight),
    bottomInset: el.closest('.shell-main')!.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom,
  }))
  expect(size.column).toBeLessThanOrEqual(size.board)
  expect(size.page).toBe(700)
  expect(size.heights[0]).toBeGreaterThan(150)
  expect(size.heights.every(height => height === size.heights[0])).toBe(true)
  expect(size.bottomInset).toBeLessThanOrEqual(32)

  await page.getByRole('button', { name: '收起侧栏' }).press('Enter')
  await home.press('ArrowDown')
  const flyout = rail.getByRole('navigation', { name: '工作台', exact: true })
  await flyout.getByRole('list', { name: '日常事务' }).getByRole('button', { name: '代办清单' }).press('Enter')
  await expect(workspace).toBeFocused()
  await expect(page.getByRole('button', { name: '展开侧栏' })).toBeVisible()
})

test('offline edits persist and choosing the cloud version replaces the local list', async ({ page, context }) => {
  await page.setViewportSize({ width: 1200, height: 700 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const token = 'a'.repeat(43)
  await context.route('**/api/v1/login', route => route.fulfill({
    json: { token, user: { id: 'member', username: 'reader', nickname: '读者', role: 'member' } },
  }))
  await context.route('**/api/v1/logout', route => route.fulfill({ json: { ok: true } }))
  let boardReads = 0
  await context.route('**/api/v1/project-todos', route => {
    expect(route.request().method()).toBe('GET')
    expect(route.request().headers().authorization).toBe(`Bearer ${token}`)
    boardReads++
    return route.fulfill({ json: {
      revision: 1, projects: [{ id: 'account-project', title: '账号项目', archived: false, tasks: [] }],
    } })
  })
  const openBoard = async (tab: Page) => {
    await tab.getByRole('button', { name: '代办清单', exact: true }).press('Enter')
    return tab.getByRole('region', { name: '代办清单', exact: true })
  }
  const fillProject = async (tab: Page, title: string) => {
    await tab.getByRole('button', { name: '新增', exact: true }).press('Enter')
    const input = tab.getByRole('dialog', { name: '新建项目' }).getByLabel('项目名称')
    await input.fill(title)
    await input.press('Enter')
    return input
  }

  await page.goto('/')
  const workspace = await openBoard(page)
  await expect(workspace.getByText('本机保存')).toBeVisible()
  await expect(workspace.getByText('暂无项目', { exact: true })).toBeVisible()
  await context.setOffline(true)
  await fillProject(page, '本机项目')
  const project = workspace.getByRole('article', { name: '本机项目' })
  await project.getByRole('button', { name: '添加任务' }).press('Enter')
  const taskInput = project.getByRole('textbox', { name: '新任务标题' })
  await taskInput.fill('离线草稿')
  await taskInput.press('Enter')
  const task = project.getByRole('button', { name: '离线草稿' })
  await expect(task).toBeVisible()
  await task.press('Enter')
  const taskDialog = page.getByRole('dialog', { name: '任务详情' })
  await taskDialog.getByLabel('任务说明').fill('离线保存的说明')
  await taskDialog.getByRole('button', { name: '保存' }).press('Enter')
  await expect(taskDialog).toBeHidden()
  await project.getByRole('checkbox', { name: '完成任务：离线草稿' }).press('Space')
  await expect(project.locator('summary')).toHaveText('已完成 1 项')
  expect(boardReads).toBe(0)
  await context.setOffline(false)

  const otherTab = await context.newPage()
  await otherTab.goto('/')
  const otherBoard = await openBoard(otherTab)
  await expect(otherBoard.getByRole('article', { name: '本机项目' })).toBeVisible()
  await fillProject(page, '第二个本机项目')
  await expect(workspace.getByRole('article', { name: '第二个本机项目' })).toBeVisible()
  const conflicting = await fillProject(otherTab, '另一个窗口添加')
  await expect(otherTab.getByRole('dialog').getByRole('alert')).toContainText('项目板已更新')
  await expect(conflicting).toHaveValue('另一个窗口添加')
  await conflicting.press('Enter')
  await expect(otherBoard.getByRole('article')).toHaveCount(3)
  await otherTab.close()

  await page.reload()
  await openBoard(page)
  await expect(workspace.getByRole('article')).toHaveCount(3)
  await expect(project.locator('summary')).toHaveText('已完成 1 项')
  await project.locator('summary').press('Enter')
  await task.press('Enter')
  await expect(taskDialog.getByLabel('任务说明')).toHaveValue('离线保存的说明')
  await taskDialog.getByRole('button', { name: '关闭弹窗' }).press('Enter')

  await page.getByRole('button', { name: '账号登录', exact: true }).press('Enter')
  await page.getByLabel('用户名', { exact: true }).fill('reader')
  await page.getByLabel('密码', { exact: true }).fill('test-password')
  await page.getByRole('button', { name: '登录工作台' }).press('Enter')
  const conflict = page.getByRole('dialog', { name: '代办清单数据冲突' })
  await conflict.getByRole('button', { name: '前往设置' }).press('Enter')
  const settings = page.getByRole('region', { name: '清单同步', exact: true })
  const localVersion = settings.getByRole('region', { name: '本机数据', exact: true })
  await localVersion.locator('summary').press('Enter')
  await expect(localVersion.getByText('离线保存的说明')).toBeVisible()
  await settings.getByRole('button', { name: '使用云端数据' }).press('Enter')
  await expect(settings.getByRole('status')).toContainText('本机与云端清单已同步')
  expect(boardReads).toBe(2)

  await page.getByRole('navigation', { name: '设置二级导航' }).getByRole('button', { name: '账号', exact: true }).press('Enter')
  await page.getByRole('button', { name: '退出登录' }).press('Enter')
  await expect(page.getByRole('region', { name: '账号', exact: true }).getByText('未登录')).toBeVisible()
  const rail = page.getByRole('navigation', { name: '一级导航', exact: true })
  await rail.getByRole('button', { name: '工作台', exact: true }).press('Enter')
  await openBoard(page)
  await expect(workspace.getByText('本机保存')).toBeVisible()
  await expect(workspace.getByRole('article', { name: '账号项目' })).toBeVisible()
  await expect(project).toHaveCount(0)
  expect(boardReads).toBe(2)
})

test('first sign-in uploads a local-only list and later conflicts require a fresh choice', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  let cloud: ProjectBoard = { revision: 0, projects: [] }
  const replacements: number[] = []
  await page.route('**/api/v1/login', route => route.fulfill({
    json: { token: 'a'.repeat(43), user: { id: 'member', username: 'reader', nickname: '读者', role: 'member' } },
  }))
  await page.route('**/api/v1/logout', route => route.fulfill({ json: { ok: true } }))
  await page.route('**/api/v1/project-todos', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: cloud })
    const { revision, command } = route.request().postDataJSON()
    if (revision !== cloud.revision) return route.fulfill({ json: { status: 'conflict', board: cloud } })
    if (command.type === 'board.replace') {
      replacements.push(revision)
      cloud = { revision: revision + 1, projects: command.projects }
    } else {
      expect(command.type).toBe('project.create')
      cloud = { revision: revision + 1, projects: [...cloud.projects,
        { id: command.id, title: command.title, archived: false, tasks: [] }] }
    }
    return route.fulfill({ json: { status: 'saved', board: cloud } })
  })
  const workbench = page.getByRole('navigation', { name: '一级导航', exact: true }).getByRole('button', { name: '工作台', exact: true })
  const openBoard = () => page.getByRole('button', { name: '代办清单', exact: true }).press('Enter')
  const workspace = page.getByRole('region', { name: '代办清单', exact: true })
  const conflict = page.getByRole('dialog', { name: '代办清单数据冲突' })
  const login = async () => {
    await page.getByRole('button', { name: '账号登录', exact: true }).press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Aye App', exact: true })
    await dialog.getByLabel('用户名').fill('reader')
    await dialog.getByLabel('密码').fill('test-password')
    await dialog.getByRole('button', { name: '登录工作台' }).press('Enter')
  }
  const logout = async () => {
    await workbench.press('Enter')
    await page.getByRole('button', { name: '我的账号：读者' }).press('Enter')
    await page.getByRole('button', { name: '退出登录' }).press('Enter')
    await expect(page.getByRole('region', { name: '账号', exact: true }).getByText('未登录')).toBeVisible()
    await workbench.press('Enter')
    await openBoard()
    await expect(workspace.getByText('本机保存')).toBeVisible()
  }
  const add = async (title: string) => {
    await workspace.getByRole('button', { name: '新增', exact: true }).press('Enter')
    const name = page.getByRole('dialog', { name: '新建项目' }).getByLabel('项目名称')
    await name.fill(title)
    await name.press('Enter')
    await expect(workspace.getByRole('article', { name: title, exact: true })).toBeVisible()
  }

  await page.goto('/')
  await openBoard()
  await add('本机项目')
  await login()
  await expect.poll(() => cloud.projects.map(project => project.title)).toEqual(['本机项目'])
  await expect(conflict).toHaveCount(0)
  await add('登录后新增')
  await logout()
  await expect(workspace.getByRole('article', { name: '登录后新增' })).toBeVisible()

  await add('退出后新增')
  await login()
  await expect.poll(() => cloud.projects.map(project => project.title)).toEqual(['本机项目', '登录后新增', '退出后新增'])
  await expect(conflict).toHaveCount(0)
  expect(replacements).toEqual([0, 2])
  await logout()

  await add('本机另有修改')
  cloud = { revision: 4, projects: [...cloud.projects,
    { id: 'other-device', title: '云端另有修改', archived: false, tasks: [] }] }
  await login()
  await conflict.getByRole('button', { name: '前往设置' }).press('Enter')
  const panel = page.getByRole('region', { name: '清单同步', exact: true })
  await expect(panel.getByRole('button', { name: '使用本机数据' })).toBeVisible()
  cloud = { ...cloud, revision: 5 }
  await panel.getByRole('button', { name: '使用本机数据' }).press('Enter')
  await expect(panel.getByRole('alert')).toContainText('清单在确认期间有更新')
  expect(replacements).toEqual([0, 2])
  await panel.getByRole('button', { name: '使用本机数据' }).press('Enter')
  await expect(panel.getByRole('status')).toContainText('本机与云端清单已同步')
  expect(replacements).toEqual([0, 2, 5])
  expect(cloud.projects.map(project => project.title)).toEqual(['本机项目', '登录后新增', '退出后新增', '本机另有修改'])
  await logout()
  await expect(workspace.getByRole('article', { name: '本机另有修改' })).toBeVisible()

  const renameLocal = async (from: string, to: string) => {
    const column = workspace.getByRole('article', { name: from, exact: true })
    await column.getByRole('button', { name: `项目操作：${from}` }).press('Enter')
    await column.getByRole('button', { name: '编辑项目', exact: true }).press('Enter')
    const dialog = page.getByRole('dialog', { name: '项目设置', exact: true })
    await dialog.getByLabel('项目名称').fill(to)
    await dialog.getByRole('button', { name: '保存', exact: true }).press('Enter')
    await expect(dialog).toBeHidden()
  }
  const storedRevision = () => page.evaluate(() => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open('aye.project-todos', 1)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('boards', 'readonly')
      const request = tx.objectStore('boards').get('local')
      tx.oncomplete = () => { db.close(); resolve(request.result.revision) }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }))
  const beforeUnchanged = await storedRevision()
  await renameLocal('本机项目', '本机项目')
  expect(await storedRevision()).toBe(beforeUnchanged)
  await renameLocal('本机项目', '临时修改')
  await renameLocal('临时修改', '本机项目')
  cloud = { revision: 7, projects: cloud.projects.map((project, index) =>
    index === 0 ? { ...project, title: '这次只有云端改过' } : project,
  ) }
  await login()
  await expect(workspace.getByRole('article', { name: '这次只有云端改过' })).toBeVisible()
  await expect(conflict).toHaveCount(0)
  expect(replacements).toEqual([0, 2, 5])
})

test('an older account service keeps local editing available until sync can recover', async ({ page }) => {
  let available = false
  let disconnected = false
  const cloud: ProjectBoard = { revision: 0, projects: [] }
  await page.route('**/api/v1/project-todos', route => {
    if (disconnected) return route.abort('internetdisconnected')
    if (!available) return route.fulfill({ status: 404, json: { error: 'Route unavailable' } })
    if (route.request().method() === 'GET') return route.fulfill({ json: cloud })
    const { revision, command } = route.request().postDataJSON()
    expect(revision).toBe(0)
    expect(command.type).toBe('board.replace')
    cloud.projects = command.projects
    cloud.revision++
    return route.fulfill({ json: { status: 'saved', board: cloud } })
  })

  await page.goto('/')
  await signInForSync(page)
  const navigation = page.getByRole('navigation', { name: '工作台二级导航' })
  const entry = navigation.getByRole('button', { name: '代办清单', exact: true })
  await entry.press('Enter')
  const board = page.getByRole('region', { name: '代办清单', exact: true })
  await expect(board.getByText(/当前账号服务不支持代办清单/)).toBeVisible()
  await expect(board.getByText('本机保存')).toBeVisible()
  await board.getByRole('button', { name: '新增', exact: true }).click()
  const title = page.getByRole('dialog', { name: '新建项目' }).getByLabel('项目名称')
  await title.fill('离线编辑的项目')
  await title.press('Enter')
  const local = board.getByRole('article', { name: '离线编辑的项目' })
  await expect(local).toBeVisible()
  await navigation.getByRole('button', { name: '首页', exact: true }).click()
  await entry.press('Enter')
  await expect(local).toBeVisible()
  await expect(page.getByRole('button', { name: '我的账号：读者' })).toBeVisible()

  available = true
  await board.getByRole('button', { name: '重试同步' }).click()
  await expect.poll(() => cloud.revision).toBe(1)
  await expect(board.getByRole('button', { name: '新增', exact: true })).toBeEnabled()
  await expect(board.getByText('本机保存')).toHaveCount(0)
  await expect(local).toBeVisible()
  expect(cloud.projects.map(project => project.title)).toEqual(['离线编辑的项目'])

  disconnected = true
  await board.getByRole('button', { name: '新增', exact: true }).click()
  await title.fill('断网时暂存的项目')
  await title.press('Enter')
  await expect(board.getByText('本机保存')).toBeVisible()
  await expect(title).toHaveValue('断网时暂存的项目')
  await expect(page.getByRole('button', { name: '创建项目', exact: true })).toBeEnabled()
  await title.press('Enter')
  await expect(board.getByRole('article', { name: '断网时暂存的项目' })).toBeVisible()
  expect(cloud.projects).toHaveLength(1)
})

test('an empty local board downloads the account list and keeps it after reload', async ({ page }) => {
  await page.route('**/api/v1/login', route => route.fulfill({
    json: { token: 'a'.repeat(43), user: { id: 'member', username: 'reader', nickname: '读者', role: 'member' } },
  }))
  await page.route('**/api/v1/project-todos', route => {
    expect(route.request().method()).toBe('GET')
    return route.fulfill({ json: {
      revision: 3, projects: [{ id: 'cloud-project', title: '从云端下载的项目', archived: false, tasks: [] }],
    } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: '账号登录', exact: true }).press('Enter')
  await page.getByLabel('用户名').fill('reader')
  await page.getByLabel('密码').fill('test-password')
  await page.getByRole('button', { name: '登录工作台' }).press('Enter')
  await expect(page.getByRole('dialog', { name: 'Aye App', exact: true })).toBeHidden()
  const open = page.getByRole('button', { name: '代办清单', exact: true })
  await open.press('Enter')
  const item = page.getByRole('article', { name: '从云端下载的项目', exact: true })
  await expect(item).toBeVisible()
  await expect(page.getByRole('dialog', { name: '代办清单数据冲突' })).toHaveCount(0)
  await page.reload()
  await open.press('Enter')
  await expect(page.getByText('本机保存')).toBeVisible()
  await expect(item).toBeVisible()
})

test('a concurrent local write keeps the signed-in task draft available for retry', async ({ page, context }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  let cloud: ProjectBoard = { revision: 1, projects: [
    { id: randomUUID(), title: '共享项目', archived: false, tasks: [] },
  ] }
  await page.route('**/api/v1/project-todos', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: cloud })
    const { revision, command } = route.request().postDataJSON()
    expect(revision).toBe(cloud.revision)
    if (command.type === 'board.replace') cloud = { revision: revision + 1, projects: command.projects }
    else {
      expect(command.type).toBe('task.create')
      cloud.projects[0].tasks.push({ id: command.id, title: command.title, description: '', dueDate: null, completed: false })
      cloud.revision++
    }
    return route.fulfill({ json: { status: 'saved', board: cloud } })
  })
  await page.goto('/')
  await signInForSync(page)
  await page.getByRole('button', { name: '代办清单', exact: true }).press('Enter')
  const fillTask = async (tab: Page, title: string) => {
    const column = tab.getByRole('article', { name: '共享项目' })
    await column.getByRole('button', { name: '添加任务' }).press('Enter')
    const input = column.getByRole('textbox', { name: '新任务标题' })
    await input.fill(title)
    return input
  }

  const draft = await fillTask(page, '保留的草稿')
  const other = await context.newPage()
  await other.goto('/')
  await other.getByRole('button', { name: '代办清单', exact: true }).press('Enter')
  await (await fillTask(other, '另一窗口的任务')).press('Enter')
  await expect(other.getByRole('button', { name: '另一窗口的任务' })).toBeVisible()
  await other.close()

  await draft.press('Enter')
  await expect(page.getByRole('button', { name: '另一窗口的任务' })).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('项目板已更新')
  await expect(draft).toHaveValue('保留的草稿')
  await expect(draft).toBeFocused()
  await draft.press('Enter')
  await expect(page.getByRole('button', { name: '保留的草稿' })).toBeVisible()
  expect(cloud.projects[0].tasks.map(task => task.title)).toEqual(['另一窗口的任务', '保留的草稿'])
})

test('an existing oversized board can be shortened and synchronized while signed in', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  let cloud: ProjectBoard = { revision: 0, projects: [] }
  const project = { id: randomUUID(), title: '较大的本机清单', archived: false, tasks: [] as ProjectBoard['projects'][number]['tasks'] }
  const board: ProjectBoard = { revision: 1, projects: [project] }
  while (Buffer.byteLength(JSON.stringify(board)) <= 240 * 1024) {
    project.tasks.push({ id: randomUUID(), title: `任务 ${project.tasks.length + 1}`,
      description: '测'.repeat(450), dueDate: null, completed: false })
  }
  await page.route('**/api/v1/project-todos', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: cloud })
    const { revision, command } = route.request().postDataJSON()
    expect(command.type).toBe('board.replace')
    expect(revision).toBe(cloud.revision)
    cloud = { revision: revision + 1, projects: command.projects }
    expect(Buffer.byteLength(JSON.stringify(cloud))).toBeLessThanOrEqual(240 * 1024)
    return route.fulfill({ json: { status: 'saved', board: cloud } })
  })
  await page.goto('/')
  await page.evaluate(snapshot => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('aye.project-todos', 1)
    open.onupgradeneeded = () => { open.result.createObjectStore('boards') }
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('boards', 'readwrite')
      tx.objectStore('boards').put(snapshot, 'local')
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }), board)
  await page.getByRole('button', { name: '代办清单', exact: true }).press('Enter')
  const workspace = page.getByRole('region', { name: '代办清单', exact: true })
  const column = workspace.getByRole('article', { name: project.title, exact: true })
  await column.getByRole('button', { name: '添加任务' }).press('Enter')
  const input = column.getByRole('textbox', { name: '新任务标题' })
  await input.fill('超过容量的新增任务')
  await input.press('Enter')
  await expect(column.getByRole('alert')).toContainText('清单超过 240 KiB')
  await input.press('Escape')

  await signInForSync(page)
  await expect(workspace.getByRole('alert')).toContainText('本机清单超过云端 240 KiB 容量')
  await expect(workspace.getByText('本机保存')).toBeVisible()
  expect(cloud.projects).toEqual([])
  for (const name of ['任务 1', '任务 2']) {
    await column.getByRole('button', { name, exact: true }).press('Enter')
    const editor = page.getByRole('dialog', { name: '任务详情' })
    await editor.getByLabel('任务说明').clear()
    await editor.getByRole('button', { name: '保存' }).press('Enter')
    await expect(editor).toBeHidden()
  }
  await workspace.getByRole('button', { name: '重试同步' }).press('Enter')
  await expect.poll(() => cloud.revision).toBe(1)
  await expect(workspace.getByRole('button', { name: '新增', exact: true })).toBeEnabled()
  await expect(workspace.getByRole('alert')).toHaveCount(0)
  await expect(workspace.getByText('本机保存')).toHaveCount(0)
  await expect(column).toBeVisible()
  expect(cloud.projects[0].tasks).toHaveLength(project.tasks.length)
  expect(cloud.projects[0].tasks[0].description).toBe('')
})

test('today, the inbox and project cards edit the same task and preserve its plan after reload', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date(2026, 11, 6, 12))
  await page.goto('/')
  const entry = page.getByRole('button', { name: '代办清单', exact: true })
  await entry.press('Enter')
  const board = page.getByRole('region', { name: '代办清单', exact: true })
  const tabs = board.getByRole('tablist', { name: '清单视图' })
  const inbox = tabs.getByRole('tab', { name: '收件箱' })
  const today = tabs.getByRole('tab', { name: '今天' })
  const projects = tabs.getByRole('tab', { name: '项目' })
  await board.getByRole('button', { name: '新增', exact: true }).click()
  const name = page.getByRole('dialog', { name: '新建项目' }).getByLabel('项目名称')
  await name.fill('版本发布')
  await name.press('Enter')
  await expect(name).toBeHidden()
  await projects.press('ArrowLeft')
  await expect(inbox).toBeFocused()
  const capture = board.getByRole('textbox', { name: '收件箱任务标题' })
  await capture.fill('验证安装包')
  await capture.press('Enter')
  await expect(capture).toHaveValue('')
  await expect(capture).toBeFocused()
  const task = board.getByRole('button', { name: '验证安装包', exact: true })
  await task.click()
  const editor = page.getByRole('dialog', { name: '任务详情' })
  await editor.getByLabel('计划处理日', { exact: true }).fill('2026-12-06')
  await editor.getByLabel('截止日期（可选）', { exact: true }).fill('2026-12-08')
  await editor.getByLabel('所属项目').selectOption({ label: '版本发布' })
  const check = editor.getByRole('textbox', { name: '新检查项' })
  await check.fill('运行测试')
  await check.press('Enter')
  await check.fill('安装并启动')
  await editor.getByRole('button', { name: '添加检查项' }).click()
  await editor.getByRole('checkbox', { name: '运行测试' }).check()
  await editor.getByLabel('关联链接').fill('https://example.org/release')
  await editor.getByRole('button', { name: '保存', exact: true }).click()
  await expect(editor).toBeHidden()
  await expect(task).toHaveCount(0)

  await today.click()
  const scheduled = board.getByRole('region', { name: '今天要做' })
  await expect(scheduled.getByText('版本发布', { exact: true })).toBeVisible()
  await expect(scheduled.getByText('1/2', { exact: true })).toBeVisible()
  await expect(scheduled.getByText('截止 2026-12-08')).toBeVisible()
  await task.click()
  await expect(editor.getByRole('link', { name: '打开链接' })).toHaveAttribute('href', 'https://example.org/release')
  await editor.getByRole('button', { name: '取消' }).click()
  await scheduled.getByRole('button', { name: '移到明天' }).click()
  await expect(scheduled).toHaveCount(0)

  await page.reload()
  await entry.press('Enter')
  const column = board.getByRole('article', { name: '版本发布', exact: true })
  await expect(column.getByText('计划 2026-12-07')).toBeVisible()
  await column.getByRole('button', { name: '验证安装包', exact: true }).click()
  await expect(editor.getByRole('checkbox', { name: '运行测试' })).toBeChecked()
  await expect(editor.getByLabel('截止日期（可选）', { exact: true })).toHaveValue('2026-12-08')
  await editor.getByRole('button', { name: '取消' }).click()
  await today.click()
  const addToday = board.getByRole('textbox', { name: '今天的任务标题' })
  await addToday.fill('今天快速新增')
  await addToday.press('Enter')
  await expect(scheduled.getByRole('button', { name: '今天快速新增' })).toBeVisible()
  await scheduled.getByRole('checkbox', { name: '完成任务：今天快速新增' }).press('Space')
  await expect(scheduled).toHaveCount(0)
  await inbox.click()
  await expect(board.getByRole('region', { name: '已完成' }).getByRole('button', { name: '今天快速新增' })).toBeVisible()

  let cloud: ProjectBoard = { revision: 0, projects: [] }
  await page.route('**/api/v1/project-todos', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: cloud })
    const { revision, command } = route.request().postDataJSON()
    expect(revision).toBe(0)
    expect(command.type).toBe('board.replace')
    cloud = { ...cloud, revision: 1, projects: command.projects }
    return route.fulfill({ json: { status: 'saved', board: cloud } })
  })
  await signInForSync(page)
  await expect(board.getByRole('alert')).toContainText('当前账号服务需要更新后才能同步任务计划或收件箱。')
  expect(cloud.revision).toBe(0)
  cloud = { ...cloud, supportsPlanning: true }
  await board.getByRole('button', { name: '重试同步' }).click()
  await expect.poll(() => cloud.revision).toBe(1)
  const uploaded = cloud.projects.find(project => project.title === '版本发布')?.tasks[0]
  expect(uploaded?.plan).toMatchObject({ date: '2026-12-07', link: 'https://example.org/release',
    checklist: [{ title: '运行测试', completed: true }, { title: '安装并启动', completed: false }] })
})

async function signInForSync(page: Page) {
  await page.route('**/api/v1/login', route => route.fulfill({
    json: { token: 'a'.repeat(43), user: { id: 'member', username: 'reader', nickname: '读者', role: 'member' } },
  }))
  await page.getByRole('button', { name: '账号登录', exact: true }).press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Aye App', exact: true })
  await dialog.getByLabel('用户名').fill('reader')
  await dialog.getByLabel('密码').fill('test-password')
  await dialog.getByRole('button', { name: '登录工作台' }).press('Enter')
  await expect(dialog).toBeHidden()
}
