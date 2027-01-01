import { expect, test } from '@playwright/test'
import { minimumViewport } from './fixtures/desktop-viewport'

import type { Locator, Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'

import type { ProjectBoard, ProjectTodoCommand } from '../../app/src/contracts/project-todos'
import { prepareProjectBoard, signInForSync } from './fixtures/project-board'

function moreSettings(editor: Locator) {
    return editor.locator('summary').filter({ hasText: /^更多设置$/ })
}

async function expectProjectAndDateRow(dialog: Locator) {
    const project = (await dialog.getByLabel('所属项目', { exact: true }).boundingBox())!
    const date = (await dialog.getByLabel('待办日期', { exact: true }).boundingBox())!
    expect(date.y).toBeCloseTo(project.y, 0)
    expect(date.height).toBeCloseTo(project.height, 0)
    expect(date.width).toBeCloseTo(project.width, 0)
    expect(date.x).toBeGreaterThan(project.x + project.width)
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
}

async function expectDragFeedback(
    target: Locator,
    lifted: Locator,
    resting: { backgroundColor: string; borderColor: string },
) {
    await expect(target).toHaveClass(/is-drop-target/)
    await expect(target).toHaveCSS('border-color', resting.borderColor)
    await expect(target).not.toHaveCSS('background-color', resting.backgroundColor)
    await expect(lifted).toHaveClass(/is-dragging/)
    await expect(lifted).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)')
    await expect(lifted).toHaveCSS('outline-style', 'none')
    await expect(lifted).not.toHaveCSS('box-shadow', 'none')
}

// Sample the actual position while dropping, not just the final DOM order.
async function dropWithoutRebound(page: Page, lifted: Locator, axis: 'x' | 'y') {
    const recording = await lifted.evaluateHandle((element, axis) => {
        const positions: number[] = []
        let frame = 0
        const sample = () => {
            positions.push(element.getBoundingClientRect()[axis])
            frame = requestAnimationFrame(sample)
        }
        element.ownerDocument.addEventListener('pointerup', sample, { capture: true, once: true })
        return {
            stop() {
                cancelAnimationFrame(frame)
                return positions
            },
        }
    }, axis)
    try {
        await page.mouse.up()
        await expect(lifted).not.toHaveAttribute('data-dnd-dragging', /.*/)
        const positions = await recording.evaluate((recording) => recording.stop())
        const settled = (await lifted.boundingBox())![axis]
        expect(positions.length).toBeGreaterThan(0)
        const first = positions[0]
        expect(Math.min(...positions)).toBeGreaterThanOrEqual(Math.min(first, settled) - 2)
        expect(Math.max(...positions)).toBeLessThanOrEqual(Math.max(first, settled) + 2)
    } finally {
        await recording.dispose()
    }
}

function restingAppearance(card: Locator) {
    return card.evaluate((element) => {
        const { backgroundColor, borderColor } = getComputedStyle(element)
        return { backgroundColor, borderColor }
    })
}

test.beforeEach(async ({ page }) => {
    await prepareProjectBoard(page)
})

test(
    'todo view controls share the title row and keep their place between views',
    { tag: '@todos.board' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')

        const workspace = page.getByRole('region', { name: '待办清单', exact: true })
        const header = workspace.locator('.page-heading')
        const headingCopy = header.locator('.heading-copy')
        const views = workspace.getByRole('radiogroup', { name: '清单视图' })
        const newProject = header.getByRole('button', { name: '新增项目', exact: true }).first()
        const action = header.locator('.todo-create-action')
        const geometry = () => Promise.all([header, headingCopy, views, action].map((locator) => locator.boundingBox()))
        const contentGap = () =>
            workspace.locator('.empty-state').evaluate((element) => {
                const heading = element.closest('.project-todos-page')!.querySelector('.page-heading')!
                return element.getBoundingClientRect().top - heading.getBoundingClientRect().bottom
            })
        await expect(newProject).toBeVisible()
        await page.evaluate(() => document.fonts.ready.then(() => undefined))

        for (const width of [minimumViewport.width, 1360, 1600]) {
            await page.setViewportSize({ width, height: minimumViewport.height })
            await newProject.focus()
            await expect(newProject).toBeFocused()
            const addedWidth = await action.evaluate((button) => {
                const actual = button.getBoundingClientRect().width
                button.style.inlineSize = 'max-content'
                const intrinsic = button.getBoundingClientRect().width
                button.style.removeProperty('inline-size')
                return actual - intrinsic
            })
            expect(addedWidth).toBeCloseTo(0, 1)
            const projectGeometry = await geometry()
            const [headingRect, copyRect, viewsRect, actionRect] = projectGeometry
            if (!headingRect || !copyRect || !viewsRect || !actionRect) throw new Error('Missing shared controls')
            // 新增按钮紧邻视图切换左侧，窄窗仍保持一行，Tab 顺序与视觉顺序一致。
            expect(headingRect.height).toBe(34)
            expect(actionRect.x).toBeGreaterThan(copyRect.x + copyRect.width)
            expect(viewsRect.x).toBeGreaterThan(actionRect.x + actionRect.width)
            const middle = headingRect.y + headingRect.height / 2
            for (const rect of [viewsRect, actionRect])
                expect(Math.abs(rect.y + rect.height / 2 - middle)).toBeLessThan(1)
            const projects = views.getByRole('radio', { name: '项目', exact: true })
            await page.keyboard.press('Tab')
            await expect(projects).toBeFocused()
            for (const [name, actionName, emptyTitle] of [
                ['待办', '新增待办', '暂无待办'],
                ['项目', '新增项目', '暂无项目'],
            ]) {
                const option = views.getByRole('radio', { name, exact: true })
                await page.keyboard.press('ArrowRight')
                await expect(option).toBeFocused()
                await expect(option).toBeChecked()
                await expect(workspace.locator('.empty-state .empty-title')).toHaveText(emptyTitle)
                // 整页空状态带图标和新增按钮。
                await expect(workspace.locator('.empty-state.is-page .zj-icon')).toBeVisible()
                await expect(
                    workspace.locator('.empty-state').getByRole('button', { name: actionName, exact: true }),
                ).toBeEnabled()
                await expect.poll(contentGap).toBeGreaterThanOrEqual(8)
                await expect(header.getByRole('button')).toHaveCount(1)
                await expect(action).toHaveText('新增')
                await expect(action.locator('svg')).toBeVisible()
                await expect(header.getByRole('button', { name: actionName, exact: true })).toBeEnabled()
                await expect
                    .poll(geometry, { message: `Shared layout at ${width}px after switching to ${name}` })
                    .toEqual(projectGeometry)
            }
        }
        await expect(views.getByRole('radio')).toHaveCount(2)
        await views.getByText('待办', { exact: true }).click()
        await expect(views.getByRole('radio', { name: '待办', exact: true })).toBeChecked()
        await workspace.getByRole('button', { name: '新增待办', exact: true }).first().press('Enter')
        const capture = workspace.getByRole('textbox', { name: '任务标题' })
        await expect(capture).toBeFocused()
        await capture.press('Escape')
        await expect(header.getByRole('button', { name: '新增待办', exact: true }).first()).toBeFocused()
    },
)

test(
    'only the incoming todo content animates and rapid switching respects reduced motion',
    { tag: '@todo-agenda' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await page.goto('/')
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        await expect(page.getByText('暂无项目', { exact: true })).toBeVisible()
        const views = page.getByRole('radiogroup', { name: '清单视图' })
        const content = page.locator('.todo-view-content')
        const toolbar = page.locator('.todo-views')
        const top = (await toolbar.boundingBox())!.y
        const [first, second] = await content.evaluate(async (panel) => {
            const select = (view: string) =>
                document.querySelector<HTMLInputElement>(`.todo-views input[value="${view}"]`)!.click()
            select('inbox')
            await Promise.resolve() // Vue patches the incoming content before the post-flush animation.
            const [previous] = panel.getAnimations()
            select('projects')
            await Promise.resolve()
            return [previous?.playState, panel.getAnimations().length]
        })
        expect(first).toBe('idle')
        expect(second).toBe(1)
        await expect(page.getByText('暂无项目', { exact: true })).toBeVisible()
        expect((await toolbar.boundingBox())!.y).toBe(top)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await views.getByRole('radio', { name: '待办', exact: true }).press('Space')
        await expect(page.getByText('暂无待办', { exact: true })).toBeVisible()
        await expect(views.getByRole('radio', { name: '待办', exact: true })).toBeFocused()
        expect(await content.evaluate((panel) => panel.getAnimations().length)).toBe(0)
    },
)

test(
    'agenda cards reflow with the content width and leave the project track horizontal',
    { tag: ['@todo-agenda', '@todos.board'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.clock.setFixedTime(new Date(2026, 11, 6, 12))
        const board: ProjectBoard = {
            revision: 1,
            projects: [
                {
                    id: '00000000-0000-4000-8000-000000000001',
                    title: '收件箱',
                    archived: false,
                    tasks: [1, 2, 3].flatMap((number) =>
                        ['2026-12-06', '2026-12-17', '2026-12-05'].map((date) => ({
                            id: randomUUID(),
                            title: `卡片任务 ${number} · ${date}${number === 3 ? 'W'.repeat(56) : ''}`,
                            description: '',
                            completed: false,
                            dueDate: date,
                        })),
                    ),
                },
                ...['发布', '文档', '测试', '验收'].map((title) => ({
                    id: randomUUID(),
                    title,
                    archived: false,
                    tasks: [],
                })),
            ],
        }
        await page.goto('/')
        await page.evaluate(
            (snapshot) =>
                new Promise<void>((resolve, reject) => {
                    const open = indexedDB.open('aye.project-todos', 1)
                    open.onupgradeneeded = () => {
                        open.result.createObjectStore('boards')
                    }
                    open.onerror = () => reject(open.error)
                    open.onsuccess = () => {
                        const db = open.result
                        const tx = db.transaction('boards', 'readwrite')
                        tx.objectStore('boards').put(snapshot, 'local')
                        tx.oncomplete = () => {
                            db.close()
                            resolve()
                        }
                        tx.onabort = () => {
                            db.close()
                            reject(tx.error)
                        }
                    }
                }),
            board,
        )
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        const workspace = page.getByRole('region', { name: '待办清单', exact: true })
        const select = (name: string) => workspace.getByRole('radio', { name, exact: true }).press('Space')
        await select('待办')
        const today = workspace.getByRole('region', { name: '最近' })
        const cards = today.getByRole('listitem')
        await expect(cards).toHaveCount(3)
        const agendaSurface = await restingAppearance(cards.first())
        const agendaShadow = await cards.first().evaluate((element) => getComputedStyle(element).boxShadow)
        // A legacy stored title never appears as the visible task source.
        await expect(cards.first().locator('.agenda-project')).toHaveCount(0)
        await expect(cards.first().getByText('收件箱', { exact: true })).toHaveCount(0)
        const title = cards.first().getByRole('button', { name: '卡片任务 1 · 2026-12-06', exact: true })
        await title.focus()
        const columns = (list: typeof cards) =>
            list.evaluateAll((items) => new Set(items.map((item) => item.getBoundingClientRect().x)).size)
        await today.evaluate((element) => {
            element.style.maxInlineSize = '410px'
        })
        await expect.poll(() => columns(cards)).toBe(1)
        await today.evaluate((element) => {
            element.style.removeProperty('max-inline-size')
        })
        await page.setViewportSize({ width: 1440, height: 900 })
        await expect.poll(() => columns(cards)).toBeGreaterThanOrEqual(3)
        await expect(title).toBeFocused()
        await page.setViewportSize(minimumViewport)
        await expect.poll(() => columns(cards)).toBeGreaterThanOrEqual(2)
        await expect
            .poll(() => cards.evaluateAll((items) => items.every((item) => item.scrollWidth <= item.clientWidth)))
            .toBe(true)
        await page.setViewportSize(minimumViewport)
        await page.getByRole('button', { name: '收起侧栏' }).press('Enter')
        await expect.poll(() => columns(cards)).toBeGreaterThanOrEqual(2)

        for (const group of ['逾期', '更晚']) {
            const items = workspace.getByRole('region', { name: group }).getByRole('listitem')
            await expect(items.first()).toBeVisible()
            await expect.poll(() => columns(items)).toBeGreaterThanOrEqual(2)
        }
        await select('项目')
        const track = workspace.getByRole('region', { name: '项目列表' })
        const projects = track.getByRole('article')
        await expect(projects).toHaveCount(4)
        expect(await restingAppearance(projects.first())).toEqual(agendaSurface)
        await expect(projects.first()).toHaveCSS('box-shadow', agendaShadow)
        await expect(track).toHaveCSS('grid-auto-flow', 'column')
        for (const size of [{ width: 1280, height: 900 }, minimumViewport]) {
            await page.setViewportSize(size)
            const panel = (await workspace.boundingBox())!
            const firstProject = (await projects.first().boundingBox())!
            const sideInset = firstProject.x - panel.x
            const bottomInset = panel.y + panel.height - firstProject.y - firstProject.height
            expect(bottomInset).toBeCloseTo(sideInset, 0)
            // 同一窗口内容从溢出到放得下时，卡片底边不应移动。
            await track.evaluate((el) => {
                el.style.gridAutoColumns = '20%'
            })
            await expect.poll(() => track.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
            expect((await projects.first().boundingBox())!.height).toBeCloseTo(firstProject.height, 0)
            await track.evaluate((el) => {
                el.style.removeProperty('grid-auto-columns')
            })
        }
        await page.setViewportSize(minimumViewport)
        await expect(track).not.toHaveCSS('scrollbar-width', 'none')
        const bar = await track.evaluate((el) => ({
            background: getComputedStyle(el, '::-webkit-scrollbar-track').backgroundColor,
            arrows: getComputedStyle(el, '::-webkit-scrollbar-button').display,
            height: Math.round(el.getBoundingClientRect().height) - el.clientHeight,
        }))
        expect(bar.background).toBe('rgba(0, 0, 0, 0)')
        expect(bar.arrows).toBe('none')
        await expect
            .poll(() => track.evaluate((element) => element.scrollWidth - element.clientWidth))
            .toBeGreaterThan(0)
        if (bar.height > 0) {
            const box = (await track.boundingBox())!
            const y = box.y + box.height - bar.height / 2
            await page.mouse.move(box.x + 90, y)
            await page.mouse.down()
            await page.mouse.move(box.x + 250, y, { steps: 8 })
            await page.mouse.up()
            await expect.poll(() => track.evaluate((el) => el.scrollLeft)).toBeGreaterThan(100)
            await track.evaluate((el) => {
                el.scrollLeft = 0
            })
        }
        await track.focus()
        await expect(track).toBeFocused()
        await track.press('ArrowRight')
        await expect.poll(() => track.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)
    },
)

test(
    'project columns support keyboard edits, retries, ordering and archive on a narrow window',
    { tag: ['@todos.board', '@todos.editor'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const token = 'a'.repeat(43)
        await page.route('**/api/v1/login', (route) =>
            route.fulfill({
                json: { token, user: { id: 'member', username: 'reader', nickname: '读者', role: 'member' } },
            }),
        )
        let board: ProjectBoard = { revision: 0, projects: [] }
        const requests: { revision: number; command: ProjectTodoCommand }[] = []
        let reorderResponse: Promise<boolean> | undefined
        function holdReorder() {
            let release!: (saved: boolean) => void
            reorderResponse = new Promise((resolve) => {
                release = resolve
            })
            return release
        }
        await page.route('**/api/v1/project-todos', async (route) => {
            expect(route.request().headers().authorization).toBe(`Bearer ${token}`)
            if (route.request().method() === 'GET') return route.fulfill({ json: board })
            const request = route.request().postDataJSON() as (typeof requests)[number]
            requests.push(request)
            const { command, revision } = request
            const replacement = route.request().postDataJSON()
            if (replacement.command.type === 'board.replace') {
                expect(replacement.revision).toBe(board.revision)
                board = { ...board, revision: board.revision + 1, projects: replacement.command.projects }
                return route.fulfill({ json: { status: 'saved', board } })
            }
            if (reorderResponse && (command.type === 'task.reorder' || command.type === 'project.reorder')) {
                const held = reorderResponse
                reorderResponse = undefined
                if (!(await held)) return route.fulfill({ status: 500, json: { message: '暂时无法保存' } })
            }
            if (revision !== board.revision) return route.fulfill({ json: { status: 'conflict', board } })
            const project = board.projects.find(
                (candidate) => candidate.id === ('projectId' in command ? command.projectId : command.id),
            )
            const task = project?.tasks.find((candidate) => candidate.id === command.id)
            switch (command.type) {
                case 'project.create':
                    board.projects.push({ id: command.id, title: command.title, archived: false, tasks: [] })
                    break
                case 'project.edit':
                    project!.title = command.title
                    break
                case 'project.reorder': {
                    const index = board.projects.indexOf(project!)
                    board.projects.splice(command.index, 0, board.projects.splice(index, 1)[0])
                    break
                }
                case 'project.delete':
                    board.projects.splice(board.projects.indexOf(project!), 1)
                    break
                case 'project.archive':
                    project!.archived = command.archived
                    break
                case 'task.create':
                    project!.tasks.push({
                        id: command.id,
                        title: command.title,
                        description: '',
                        dueDate: command.dueDate ?? null,
                        completed: false,
                    })
                    break
                case 'task.edit':
                    Object.assign(task!, {
                        title: command.title,
                        description: command.description,
                        dueDate: command.dueDate,
                    })
                    break
                case 'task.complete':
                    task!.completed = command.completed
                    break
                case 'task.reorder':
                case 'task.move': {
                    const tasks = project!.tasks
                    const index = tasks.indexOf(task!)
                    tasks.splice(
                        command.type === 'task.reorder' ? command.index : index + command.offset,
                        0,
                        tasks.splice(index, 1)[0],
                    )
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
        const entry = navigation.getByRole('list', { name: '日程' }).getByRole('button', { name: '待办清单' })
        await entry.press('Enter')
        await expect(home).toHaveAttribute('aria-current', 'location')
        await expect(entry).toHaveAttribute('aria-current', 'page')
        const workspace = page.getByRole('region', { name: '待办清单', exact: true })
        await expect(workspace.getByRole('heading', { name: '待办清单', exact: true })).toBeVisible()
        await expect(workspace.getByText('本机保存')).toHaveCount(0)
        await page.getByRole('button', { name: '账号登录', exact: true }).press('Enter')
        await page.getByLabel('用户名', { exact: true }).fill('reader')
        await page.getByLabel('密码', { exact: true }).fill('test-password')
        await page.getByRole('button', { name: '登录工作台' }).press('Enter')
        await expect(workspace.getByText('暂无项目', { exact: true })).toBeVisible()
        await expect(workspace.getByText('本机保存')).toHaveCount(0)

        const newProject = workspace.getByRole('button', { name: '新增项目', exact: true }).first()
        await expect(
            workspace.locator('.page-heading').getByRole('button', { name: '归档', exact: true }),
        ).toBeVisible()
        await expect(newProject).toHaveCSS('min-block-size', '28px')
        await expect(workspace.getByRole('radiogroup', { name: '清单视图' })).toBeVisible()
        const projectDialog = page.getByRole('dialog', { name: '新增项目' })
        for (const name of ['工作台发布', '设计交付', '文档整理']) {
            await expect(newProject).toBeEnabled()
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
        await expect.poll(() => track.evaluate((el) => el.scrollLeft)).toBeGreaterThan(100)
        await track.hover()
        await page.mouse.wheel(-1500, 0)
        await expect.poll(() => track.evaluate((el) => el.scrollLeft)).toBeLessThan(2)

        const project = track.getByRole('article', { name: '工作台发布' })
        const menuButton = project.getByRole('button', { name: '项目操作：工作台发布' })
        const menu = project.getByRole('group', { name: '项目操作：工作台发布' })
        const menuSurface = project.locator('.compact-flyout')
        const editAction = menu.getByRole('button', { name: '修改项目' })
        const addTask = project.getByRole('button', { name: '添加待办' })
        await expect(project.locator('header').getByRole('button', { name: '添加待办' })).toBeVisible()
        await expect(project.locator('.column-footer')).toHaveCount(0)
        await menuButton.hover()
        await expect(menu).toBeVisible()
        await expect(menu.getByRole('button')).toHaveText(['修改项目', '删除项目'])
        const compactBounds = (await menuSurface.boundingBox())!
        expect(compactBounds.width).toBeLessThan(160)
        expect(compactBounds.height).toBeLessThan(76)
        expect(compactBounds.x).toBeGreaterThanOrEqual(8)
        expect(compactBounds.x + compactBounds.width).toBeLessThanOrEqual(page.viewportSize()!.width - 8)
        await expect(menuSurface).toHaveCSS('transition-duration', '0s')
        await editAction.hover()
        await expect(menu).toBeVisible()
        await menuButton.press('ArrowDown')
        await expect(editAction).toBeFocused()
        await editAction.press('Escape')
        await expect(menu).toBeHidden()
        await expect(menuButton).toBeFocused()
        await addTask.press('Enter')
        const capture = page.getByRole('dialog', { name: '新增待办' })
        const taskInput = capture.getByRole('textbox', { name: '任务标题' })
        const saveCapture = capture.getByRole('button', { name: '保存' })
        await expect(taskInput).toBeFocused()
        await expect(project.locator('header').getByRole('textbox')).toHaveCount(0)
        await expect(capture.getByLabel('所属项目')).toHaveCount(0)
        await taskInput.fill('准备安装包')
        // 标题是两行的文本域：回车换行，Ctrl+回车保存。
        await taskInput.press('Enter')
        await page.keyboard.insertText('检查签名')
        const multiline = '准备安装包\n检查签名'
        await expect(taskInput).toHaveValue(multiline)
        expect(board.projects[0].tasks).toHaveLength(0)
        await saveCapture.press('Enter')
        await expect(capture).toBeHidden()
        await expect.poll(() => board.projects[0].tasks.length).toBe(1)
        await expect(addTask).toBeFocused()
        await addTask.press('Enter')
        await expect(taskInput).toHaveValue('')
        await taskInput.fill('验证升级')
        await saveCapture.press('Enter')
        await expect(capture).toBeHidden()
        await expect.poll(() => board.projects[0].tasks.length).toBe(2)
        await expect(addTask).toBeFocused()

        const taskRows = project.locator('.task-title')
        await expect(taskRows).toHaveText(['准备安装包 检查签名', '验证升级'])
        const row = project.getByRole('listitem').first()
        await expect(row).toHaveClass(/surface-panel is-glass/)
        await expect(row).toHaveCSS('background-image', /linear-gradient/)
        const check = await row.locator('.check-box').boundingBox()
        const text = await taskRows.first().boundingBox()
        expect(Math.abs(check!.y + check!.height / 2 - (text!.y + 10.5))).toBeLessThan(3)
        await expect(taskRows.first()).toHaveCSS('white-space', 'pre-wrap')
        await expect(project.getByRole('button', { name: /^删除待办：/ })).toHaveCount(0)
        const grip = project.locator('.task-title').filter({ hasText: /^验证升级/ })
        await grip.focus()
        await page.keyboard.press('Shift+Space')
        await page.keyboard.press('ArrowUp')
        await page.keyboard.press('Space')
        await expect(taskRows).toHaveText(['验证升级', '准备安装包 检查签名'])
        await expect(grip).toBeFocused()
        await expect(grip).toBeEnabled()
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await grip.scrollIntoViewIfNeeded()
        const dragTaskDown = async () => {
            const dropRow = project.locator('.task-row').last()
            const before = await restingAppearance(dropRow)
            const from = (await grip.boundingBox())!
            const target = (await taskRows.last().boundingBox())!
            const lifted = project
                .getByRole('listitem')
                .filter({ has: page.locator('.task-title', { hasText: /^验证升级/ }) })
            await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
            await page.mouse.down()
            await expect(lifted).toHaveClass(/is-dragging/)
            await page.mouse.move(from.x + from.width / 2, target.y + target.height / 2, { steps: 12 })
            await expectDragFeedback(dropRow, lifted, before)
            await dropWithoutRebound(page, lifted, 'y')
        }
        const sortError = workspace.locator('.message-item').getByRole('button', { name: /^关闭提示：顺序未保存/ })
        const reorderedTasks = ['准备安装包 检查签名', '验证升级']
        for (const saved of [false, true]) {
            const requestCount = requests.length
            const release = holdReorder()
            try {
                await dragTaskDown()
                await expect.poll(() => requests.length).toBe(requestCount + 1)
                expect(requests.at(-1)?.command).toMatchObject({ type: 'task.reorder', index: 1 })
                await expect(grip).toBeDisabled()
                await expect(track.locator('[data-dnd-dragging], [data-dnd-placeholder]')).toHaveCount(0)
                await expect(taskRows).toHaveText(reorderedTasks)
                await expect(sortError).toHaveCount(0)
            } finally {
                release(saved)
            }
            await expect(grip).toBeEnabled()
            await expect(taskRows).toHaveText(saved ? reorderedTasks : [...reorderedTasks].reverse())
            if (!saved) await sortError.click()
            expect(requests).toHaveLength(requestCount + 1)
        }
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.setViewportSize(minimumViewport)

        const verify = project.locator('.task-title').filter({ hasText: /^验证升级/ })
        await verify.press('Enter')
        const task = page.getByRole('dialog', { name: '修改待办' })
        await expect(task.getByLabel('任务标题')).toBeFocused()
        const projectField = task.getByLabel('所属项目', { exact: true })
        const dateField = task.getByLabel('待办日期', { exact: true })
        // 待办日期，加上「更多设置」里的提醒日期。
        await expect(task.locator('input[type="date"]')).toHaveCount(2)
        expect((await task.boundingBox())!.width).toBeLessThanOrEqual(482)
        await expectProjectAndDateRow(task)
        await task.evaluate((element) => {
            element.style.inlineSize = '328px'
        })
        expect((await dateField.boundingBox())!.y).toBeGreaterThan((await projectField.boundingBox())!.y)
        expect(await task.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
        expect((await task.boundingBox())!.width).toBeLessThanOrEqual(328)
        await moreSettings(task).press('Space')
        expect((await task.getByLabel('关联链接').boundingBox())!.y).toBeGreaterThan(
            (await task.getByLabel('待办说明').boundingBox())!.y,
        )
        await task.evaluate((element) => {
            element.style.removeProperty('inline-size')
        })
        await task.getByRole('button', { name: '上移任务' }).press('Enter')
        await expect(task.getByRole('button', { name: '上移任务' })).toBeDisabled()
        await task.getByLabel('任务标题').fill('验证升级\n校验回滚')
        await task.getByLabel('待办说明').fill('检查已有数据')
        await task.getByLabel('待办日期', { exact: true }).fill('2026-12-20')
        board.projects[0].tasks[0].description = '另一台设备更新的说明'
        board = { ...board, revision: board.revision + 1 }
        await task.getByRole('button', { name: '保存' }).press('Enter')
        await expect(task).toBeHidden()
        await workspace.getByRole('button', { name: '继续编辑', exact: true }).press('Enter')
        await expect(task.getByRole('alert')).toContainText('项目板已更新')
        await moreSettings(task).press('Space')
        await expect(task.getByLabel('待办说明')).toHaveValue('检查已有数据')
        await task.locator('.latest-version summary').press('Enter')
        await expect(task.getByText('另一台设备更新的说明')).toBeVisible()
        await task.getByRole('button', { name: '保存', exact: true }).press('Enter')
        await expect(task.getByText('另一端也修改了：说明。')).toBeVisible()
        expect(board.projects[0].tasks[0].description).toBe('另一台设备更新的说明')
        await task.getByRole('button', { name: '使用我的修改' }).click()
        await expect(task).toBeHidden()
        await expect(verify).toBeFocused()
        await expect(taskRows).toHaveText(['验证升级 校验回滚', '准备安装包 检查签名'])
        const editedTask = project.getByRole('listitem').filter({ hasText: '验证升级' })
        await expect(editedTask.locator('time[datetime="2026-12-20"]')).toHaveText('2026-12-20')

        const complete = project.getByRole('checkbox', { name: /^完成任务：验证升级/ })
        await expect(complete).toBeEnabled()
        await complete.press('Space')
        const done = project.locator('summary')
        await expect(done).toHaveText('已完成 1 项')
        await expect(done).toBeFocused()
        await done.press('Enter')
        const reopen = project.getByRole('checkbox', { name: /^恢复任务：验证升级/ })
        await expect(reopen).toBeEnabled() // The optimistic move precedes the cloud write acknowledgement.
        await expect(project.locator('details').getByRole('listitem')).toHaveClass(/surface-panel is-glass/)
        await reopen.press('Space')
        await expect(verify).toBeFocused()
        await expect(done).toHaveCount(0)

        await page.setViewportSize({ width: 1260, height: 920 })
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        const handle = project.getByRole('heading', { name: '工作台发布', exact: true })
        const projectBusy = project.getByRole('button', { name: '添加待办' })
        await expect
            .poll(() => track.evaluate((element) => element.scrollWidth - element.clientWidth))
            .toBeGreaterThan(0)
        const neighbor = track.getByRole('article', { name: '设计交付' })
        const pointerReorder = async () => {
            // Let the resized track and restored focus settle before taking pointer coordinates.
            await handle.click({ trial: true })
            const before = await restingAppearance(neighbor)
            const from = await handle.boundingBox()
            const to = await neighbor.boundingBox()
            if (!from || !to) throw new Error('Project columns must be visible')
            await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
            await page.mouse.down()
            await expect(project).toHaveClass(/is-dragging/)
            await page.mouse.move(to.x + from.width / 2, from.y + from.height / 2, { steps: 16 })
            await expectDragFeedback(neighbor, project, before)
            await dropWithoutRebound(page, project, 'x')
        }
        await expect(projectBusy).toBeEnabled()
        const reorderedProjects = ['设计交付', '工作台发布', '文档整理']
        for (const saved of [false, true]) {
            const requestCount = requests.length
            const release = holdReorder()
            let settledScroll = 0
            let settledX: number | undefined
            try {
                await pointerReorder()
                await expect.poll(() => requests.length).toBe(requestCount + 1)
                expect(requests.at(-1)?.command).toMatchObject({ type: 'project.reorder', index: 1 })
                await expect(projectBusy).toBeDisabled()
                await expect(track.locator('[data-dnd-dragging], [data-dnd-placeholder]')).toHaveCount(0)
                await expect(columns.getByRole('heading')).toHaveText(reorderedProjects)
                await expect(sortError).toHaveCount(0)
                settledScroll = await track.evaluate((element) => element.scrollLeft)
                settledX = (await project.boundingBox())?.x
            } finally {
                release(saved)
            }
            await expect(projectBusy).toBeEnabled()
            await expect(columns.getByRole('heading')).toHaveText(
                saved ? reorderedProjects : ['工作台发布', '设计交付', '文档整理'],
            )
            if (!saved) await sortError.click()
            else {
                expect(await track.evaluate((element) => element.scrollLeft)).toBe(settledScroll)
                expect((await project.boundingBox())?.x).toBe(settledX)
            }
            expect(requests).toHaveLength(requestCount + 1)
        }
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const beforeCancel = requests.length
        await handle.press('Space')
        await page.keyboard.press('ArrowLeft')
        await page.keyboard.press('Escape')
        await expect(track.locator('[data-dnd-dragging], [data-dnd-placeholder]')).toHaveCount(0)
        await expect(columns.getByRole('heading')).toHaveText(reorderedProjects)
        await expect(handle).toBeFocused()
        expect(requests).toHaveLength(beforeCancel)
        const releaseKeyboard = holdReorder()
        try {
            await handle.press('Space')
            await page.keyboard.press('ArrowLeft')
            await page.keyboard.press('Space')
            await expect(projectBusy).toBeDisabled()
            await expect(columns.getByRole('heading')).toHaveText(['工作台发布', '设计交付', '文档整理'])
            await expect(handle).toBeFocused()
        } finally {
            releaseKeyboard(true)
        }
        await expect(projectBusy).toBeEnabled()
        await menuButton.press('Enter')
        await expect(editAction).toBeFocused()
        await menu.getByRole('button', { name: '修改项目' }).press('Enter')
        const settings = page.getByRole('dialog', { name: '项目设置' })
        await settings.getByLabel('项目名称').fill('桌面发布')
        await settings.getByRole('button', { name: '保存' }).press('Enter')
        const renamed = track.getByRole('article', { name: '桌面发布' })
        const renamedMenu = renamed.getByRole('button', { name: '项目操作：桌面发布' })
        await expect(renamedMenu).toBeEnabled()
        await renamedMenu.press('ArrowDown')
        await renamed.getByRole('button', { name: '修改项目' }).press('Enter')
        await settings.getByRole('button', { name: '归档项目' }).press('Enter')
        await expect(renamed).toHaveCount(0)
        await workspace.getByRole('button', { name: '归档管理' }).press('Enter')
        const archiveDialog = page.getByRole('dialog', { name: '归档管理' })
        const archivedColumn = archiveDialog.getByRole('article', { name: '桌面发布' })
        await archivedColumn.getByRole('button', { name: /^验证升级/ }).press('Enter')
        await expect(task.getByLabel('任务标题')).toHaveValue('验证升级\n校验回滚')
        await moreSettings(task).press('Space')
        await expect(task.getByLabel('待办说明')).toHaveValue('检查已有数据')
        await expect(task.getByRole('button', { name: '保存' })).toHaveCount(0)
        await task.getByRole('button', { name: '关闭', exact: true }).press('Enter')
        await archivedColumn.getByRole('button', { name: '恢复项目' }).press('Enter')
        await expect(archiveDialog.getByText('暂无归档项目')).toBeVisible()
        await archiveDialog.getByRole('button', { name: '关闭弹窗' }).press('Enter')

        await home.press('Enter')
        await expect(page.getByRole('region', { name: '首页', exact: true })).toBeVisible()
        await entry.press('Enter')
        await expect(renamed.getByRole('button', { name: '验证升级 校验回滚', exact: true })).toBeVisible()
        await expect(columns.getByRole('heading')).toHaveText(['桌面发布', '设计交付', '文档整理'])
        await page.setViewportSize(minimumViewport)
        const size = await track.evaluate((el) => ({
            board: el.clientWidth,
            column: el.querySelector('article')!.getBoundingClientRect().width,
            page: document.documentElement.scrollWidth,
            heights: Array.from(el.querySelectorAll('article'), (article) => article.clientHeight),
            bottomInset: el.closest('.shell-main')!.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom,
        }))
        expect(size.column).toBeLessThanOrEqual(size.board)
        expect(size.page).toBe(minimumViewport.width)
        expect(size.heights[0]).toBeGreaterThan(150)
        expect(size.heights.every((height) => height === size.heights[0])).toBe(true)
        expect(size.bottomInset).toBeLessThanOrEqual(32)

        await page.getByRole('button', { name: '收起侧栏' }).press('Enter')
        await expect(page.getByRole('button', { name: '展开侧栏' })).toHaveAttribute('aria-expanded', 'false')
        await home.press('ArrowDown')
        const flyout = rail.getByRole('navigation', { name: '工作台', exact: true })
        await flyout.getByRole('list', { name: '日程' }).getByRole('button', { name: '待办清单' }).press('Enter')
        await expect(workspace).toBeFocused()
        await expect(page.getByRole('button', { name: '展开侧栏' })).toBeVisible()
    },
)

test(
    'offline edits persist and choosing the cloud version replaces the local list',
    { tag: '@todos.sync' },
    async ({ page, context }) => {
        await page.setViewportSize({ width: 1200, height: 900 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const token = 'a'.repeat(43)
        await context.route('**/api/v1/login', (route) =>
            route.fulfill({
                json: { token, user: { id: 'member', username: 'reader', nickname: '读者', role: 'member' } },
            }),
        )
        await context.route('**/api/v1/logout', (route) => route.fulfill({ json: { ok: true } }))
        let boardReads = 0
        await context.route('**/api/v1/project-todos', (route) => {
            expect(route.request().method()).toBe('GET')
            expect(route.request().headers().authorization).toBe(`Bearer ${token}`)
            boardReads++
            return route.fulfill({
                json: {
                    revision: 1,
                    projects: [
                        { id: 'account-project', title: '账号项目', archived: false, tasks: [] },
                        {
                            id: '00000000-0000-4000-8000-000000000001',
                            title: '收件箱',
                            archived: false,
                            tasks: [
                                {
                                    id: 'cloud-inbox-task',
                                    title: '云端待办任务',
                                    description: '',
                                    dueDate: null,
                                    completed: false,
                                },
                            ],
                        },
                    ],
                },
            })
        })
        const openBoard = async (tab: Page) => {
            await tab.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
            return tab.getByRole('region', { name: '待办清单', exact: true })
        }
        const fillProject = async (tab: Page, title: string) => {
            await tab.getByRole('button', { name: '新增项目', exact: true }).first().press('Enter')
            const input = tab.getByRole('dialog', { name: '新增项目' }).getByLabel('项目名称')
            await input.fill(title)
            await input.press('Enter')
            return input
        }

        await page.goto('/')
        const workspace = await openBoard(page)
        await expect(workspace.getByText('本机保存')).toHaveCount(0)
        await expect(workspace.getByText('暂无项目', { exact: true })).toBeVisible()
        await context.setOffline(true)
        await fillProject(page, '本机项目')
        const project = workspace.getByRole('article', { name: '本机项目' })
        await project.getByRole('button', { name: '添加待办' }).press('Enter')
        const capture = page.getByRole('dialog', { name: '新增待办' })
        await capture.getByLabel('任务标题').fill('离线草稿')
        await capture.getByRole('button', { name: '保存' }).press('Enter')
        const task = project.getByRole('button', { name: '离线草稿', exact: true })
        await expect(task).toBeVisible()
        await task.press('Enter')
        const taskDialog = page.getByRole('dialog', { name: '修改待办' })
        await moreSettings(taskDialog).press('Space')
        await taskDialog.getByLabel('待办说明').fill('离线保存的说明')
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
        await moreSettings(taskDialog).press('Space')
        await expect(taskDialog.getByLabel('待办说明')).toHaveValue('离线保存的说明')
        await taskDialog.getByRole('button', { name: '关闭弹窗' }).press('Enter')

        await page.getByRole('button', { name: '账号登录', exact: true }).press('Enter')
        await page.getByLabel('用户名', { exact: true }).fill('reader')
        await page.getByLabel('密码', { exact: true }).fill('test-password')
        await page.getByRole('button', { name: '登录工作台' }).press('Enter')
        await expect(page.getByRole('dialog', { name: '待办清单数据冲突' })).toHaveCount(0)
        await expect(workspace.getByText('暂无项目', { exact: true })).toHaveCount(0)
        await openSyncFromStatus(page, '同步待确认')
        const settings = page.getByRole('region', { name: '数据同步', exact: true })
        const [download] = await Promise.all([
            page.waitForEvent('download'),
            settings.getByRole('button', { name: '导出两份清单' }).click(),
        ])
        const stream = await download.createReadStream()
        const chunks: Buffer[] = []
        for await (const chunk of stream) chunks.push(chunk)
        const exported = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        expect(exported.local.projects[0].title).toBe('本机项目')
        expect(exported.cloud.projects[1].title).toBe('收件箱')
        const cloudVersion = settings.getByRole('region', { name: '云端数据', exact: true })
        await cloudVersion.locator('summary').press('Enter')
        await expect(cloudVersion.getByRole('heading', { name: '待办', exact: true })).toBeVisible()
        await expect(cloudVersion.getByText('云端待办任务 · 待完成', { exact: true })).toBeVisible()
        const localVersion = settings.getByRole('region', { name: '本机数据', exact: true })
        await localVersion.locator('summary').press('Enter')
        await expect(localVersion.getByText('离线保存的说明')).toBeVisible()
        await settings.getByRole('button', { name: '使用云端数据' }).press('Enter')
        await expect(checklistSyncPanel(page).getByRole('listitem').filter({ hasText: '清单与习惯' })).toContainText(
            '已同步',
        )
        expect(boardReads).toBe(2)

        await page.getByRole('button', { name: '退出登录' }).press('Enter')
        await expect(page.getByRole('region', { name: '账号', exact: true }).getByText('未登录')).toBeVisible()
        const rail = page.getByRole('navigation', { name: '一级导航', exact: true })
        await rail.getByRole('button', { name: '工作台', exact: true }).press('Enter')
        await openBoard(page)
        await expect(workspace.getByText('本机保存')).toHaveCount(0)
        await expect(workspace.getByRole('article', { name: '账号项目' })).toBeVisible()
        await expect(project).toHaveCount(0)
        expect(boardReads).toBe(2)
    },
)

test(
    'first sign-in uploads a local-only list and later conflicts require a fresh choice',
    { tag: '@todos.sync' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        let cloud: ProjectBoard = { revision: 0, projects: [] }
        const replacements: number[] = []
        await page.route('**/api/v1/login', (route) =>
            route.fulfill({
                json: {
                    token: 'a'.repeat(43),
                    user: { id: 'member', username: 'reader', nickname: '读者', role: 'member' },
                },
            }),
        )
        await page.route('**/api/v1/logout', (route) => route.fulfill({ json: { ok: true } }))
        await page.route('**/api/v1/project-todos', (route) => {
            if (route.request().method() === 'GET') return route.fulfill({ json: cloud })
            const { revision, command } = route.request().postDataJSON()
            if (revision !== cloud.revision) return route.fulfill({ json: { status: 'conflict', board: cloud } })
            if (command.type === 'board.replace') {
                replacements.push(revision)
                cloud = { ...cloud, revision: revision + 1, projects: command.projects }
            } else {
                expect(command.type).toBe('project.create')
                cloud = {
                    ...cloud,
                    revision: revision + 1,
                    projects: [
                        ...cloud.projects,
                        {
                            id: command.id,
                            title: command.title,
                            dueDate: command.dueDate ?? undefined,
                            archived: false,
                            tasks: [],
                        },
                    ],
                }
            }
            return route.fulfill({ json: { status: 'saved', board: cloud } })
        })
        const workbench = page
            .getByRole('navigation', { name: '一级导航', exact: true })
            .getByRole('button', { name: '工作台', exact: true })
        const openBoard = () => page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        const workspace = page.getByRole('region', { name: '待办清单', exact: true })
        const conflict = syncStatusAction(page, '同步待确认')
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
            await expect(workspace.getByText('本机保存')).toHaveCount(0)
        }
        const add = async (title: string) => {
            const create = workspace.getByRole('button', { name: '新增项目', exact: true }).first()
            await expect(create).toBeEnabled()
            await create.press('Enter')
            const name = page.getByRole('dialog', { name: '新增项目' }).getByLabel('项目名称')
            await name.fill(title)
            await name.press('Enter')
            await expect(workspace.getByRole('article', { name: title, exact: true })).toBeVisible()
        }

        await page.goto('/')
        await openBoard()
        await add('本机项目')
        await login()
        await expect.poll(() => cloud.projects.map((project) => project.title)).toEqual(['本机项目'])
        await expect(conflict).toHaveCount(0)
        await add('登录后新增')
        await logout()
        await expect(workspace.getByRole('article', { name: '登录后新增' })).toBeVisible()

        await add('退出后新增')
        await login()
        await expect
            .poll(() => cloud.projects.map((project) => project.title))
            .toEqual(['本机项目', '登录后新增', '退出后新增'])
        await expect(conflict).toHaveCount(0)
        expect(replacements).toEqual([0, 2])
        await logout()

        await add('本机另有修改')
        cloud = {
            ...cloud,
            revision: 4,
            projects: [...cloud.projects, { id: 'other-device', title: '云端另有修改', archived: false, tasks: [] }],
        }
        await login()
        await openSyncFromStatus(page, '同步待确认')
        const panel = page.getByRole('region', { name: '数据同步', exact: true })
        await expect(panel.getByRole('button', { name: '使用本机数据' })).toBeVisible()
        cloud = { ...cloud, revision: 5 }
        await panel.getByRole('button', { name: '使用本机数据' }).press('Enter')
        await expect(panel.getByRole('region', { name: '比较清单版本' }).getByRole('alert')).toContainText(
            '清单在确认期间有更新',
        )
        expect(replacements).toEqual([0, 2])
        await panel.getByRole('button', { name: '使用本机数据' }).press('Enter')
        await expect(checklistSyncPanel(page).getByRole('listitem').filter({ hasText: '清单与习惯' })).toContainText(
            '已同步',
        )
        expect(replacements).toEqual([0, 2, 5])
        expect(cloud.projects.map((project) => project.title)).toEqual([
            '本机项目',
            '登录后新增',
            '退出后新增',
            '本机另有修改',
        ])
        await logout()
        await expect(workspace.getByRole('article', { name: '本机另有修改' })).toBeVisible()

        const renameLocal = async (from: string, to: string) => {
            const column = workspace.getByRole('article', { name: from, exact: true })
            await column.getByRole('button', { name: `项目操作：${from}` }).press('Enter')
            await column.getByRole('button', { name: '修改项目', exact: true }).press('Enter')
            const dialog = page.getByRole('dialog', { name: '项目设置', exact: true })
            await dialog.getByLabel('项目名称').fill(to)
            await dialog.getByRole('button', { name: '保存', exact: true }).press('Enter')
            await expect(dialog).toBeHidden()
        }
        const storedRevision = () =>
            page.evaluate(
                () =>
                    new Promise<number>((resolve, reject) => {
                        const open = indexedDB.open('aye.project-todos', 1)
                        open.onerror = () => reject(open.error)
                        open.onsuccess = () => {
                            const db = open.result
                            const tx = db.transaction('boards', 'readonly')
                            const request = tx.objectStore('boards').get('local')
                            tx.oncomplete = () => {
                                db.close()
                                resolve(request.result.revision)
                            }
                            tx.onabort = () => {
                                db.close()
                                reject(tx.error)
                            }
                        }
                    }),
            )
        const beforeUnchanged = await storedRevision()
        await renameLocal('本机项目', '本机项目')
        expect(await storedRevision()).toBe(beforeUnchanged)
        await renameLocal('本机项目', '临时修改')
        await renameLocal('临时修改', '本机项目')
        cloud = {
            ...cloud,
            revision: 7,
            projects: cloud.projects.map((project, index) =>
                index === 0 ? { ...project, title: '这次只有云端改过' } : project,
            ),
        }
        await login()
        await expect(workspace.getByRole('article', { name: '这次只有云端改过' })).toBeVisible()
        await expect(conflict).toHaveCount(0)
        expect(replacements).toEqual([0, 2, 5])
    },
)

test(
    'choosing cloud in a conflict preserves the remote project without uploading local edits',
    { tag: '@todos.sync' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.clock.setFixedTime(new Date(2026, 11, 7, 12))
        const cloud: ProjectBoard = {
            revision: 3,
            projects: [{ id: randomUUID(), title: '云端项目', archived: false, tasks: [] }],
        }
        let writes = 0
        await page.route('**/api/v1/project-todos', (route) => {
            if (route.request().method() === 'GET') return route.fulfill({ json: cloud })
            writes++
            return route.fulfill({ status: 500 })
        })
        await page.goto('/')
        const entry = page.getByRole('button', { name: '待办清单', exact: true })
        await entry.press('Enter')
        await page.getByRole('radio', { name: '项目', exact: true }).press('Space')
        await page.getByRole('button', { name: '新增项目', exact: true }).first().press('Enter')
        const dialog = page.getByRole('dialog', { name: '新增项目', exact: true })
        await dialog.getByLabel('项目名称').fill('本机带截止日的项目')
        await expect(dialog.getByLabel('项目截止日期（可选）', { exact: true })).toHaveValue('2026-12-07')
        await dialog.getByRole('button', { name: '保存', exact: true }).press('Enter')
        await expect(dialog).toBeHidden()
        await signInForSync(page)
        await openSyncFromStatus(page, '同步待确认')
        const settings = page.getByRole('region', { name: '数据同步', exact: true })
        await expect(settings.getByRole('button', { name: '使用本机数据' })).toBeEnabled()
        await expect(settings.getByRole('button', { name: '导出两份清单' })).toBeEnabled()
        await settings.getByRole('button', { name: '使用云端数据' }).press('Enter')
        await expect(checklistSyncPanel(page).getByRole('listitem').filter({ hasText: '清单与习惯' })).toContainText(
            '已同步',
        )
        await page
            .getByRole('navigation', { name: '一级导航' })
            .getByRole('button', { name: '工作台', exact: true })
            .press('Enter')
        await entry.press('Enter')
        await expect(page.getByRole('article', { name: '云端项目' })).toBeVisible()
        await expect(page.getByRole('article', { name: '本机带截止日的项目' })).toHaveCount(0)
        expect(writes).toBe(0)
    },
)

test(
    'when the endpoint is unavailable local editing continues until sync recovers',
    { tag: '@todos.sync' },
    async ({ page }) => {
        let available = false
        let disconnected = false
        const cloud: ProjectBoard = { revision: 0, projects: [] }
        await page.route('**/api/v1/project-todos', (route) => {
            if (disconnected) return route.abort('internetdisconnected')
            if (!available) return route.fulfill({ status: 404, json: { error: 'Route unavailable' } })
            if (route.request().method() === 'GET') return route.fulfill({ json: cloud })
            const { revision, command } = route.request().postDataJSON()
            expect(revision).toBe(cloud.revision)
            expect(command.type).toBe('board.replace')
            cloud.projects = command.projects
            cloud.revision++
            return route.fulfill({ json: { status: 'saved', board: cloud } })
        })

        await page.goto('/')
        await signInForSync(page)
        const navigation = page.getByRole('navigation', { name: '工作台二级导航' })
        const entry = navigation.getByRole('button', { name: '待办清单', exact: true })
        await entry.press('Enter')
        const board = page.getByRole('region', { name: '待办清单', exact: true })
        await expect(board.getByText(/当前账号服务不支持待办清单/)).toHaveCount(0)
        await expect(syncStatusAction(page, '待办未同步')).toBeVisible()
        await expect(board.getByText('本机保存')).toHaveCount(0)
        await board.getByRole('button', { name: '新增项目', exact: true }).first().click()
        const title = page.getByRole('dialog', { name: '新增项目' }).getByLabel('项目名称')
        await title.fill('离线编辑的项目')
        await title.press('Enter')
        const local = board.getByRole('article', { name: '离线编辑的项目' })
        await expect(local).toBeVisible()
        await navigation.getByRole('button', { name: '首页', exact: true }).click()
        await entry.press('Enter')
        await expect(local).toBeVisible()
        await expect(page.getByRole('button', { name: '我的账号：读者' })).toBeVisible()

        await openSyncFromStatus(page, '待办未同步')
        await expect(checklistSyncPanel(page).getByRole('alert')).toContainText('当前账号服务不支持待办清单')
        available = true
        await checklistSyncPanel(page).getByRole('button', { name: '重试同步' }).click()
        await expect.poll(() => cloud.revision).toBe(1)
        await page
            .getByRole('navigation', { name: '一级导航' })
            .getByRole('button', { name: '工作台', exact: true })
            .press('Enter')
        await entry.press('Enter')
        await expect(board.getByRole('button', { name: '新增项目', exact: true }).first()).toBeEnabled()
        await expect(board.getByText('本机保存')).toHaveCount(0)
        await expect(local).toBeVisible()
        expect(cloud.projects.map((project) => project.title)).toEqual(['离线编辑的项目'])

        disconnected = true
        await board.getByRole('button', { name: '新增项目', exact: true }).first().click()
        await title.fill('断网时暂存的项目')
        await title.press('Enter')
        await expect(board.getByText('本机保存')).toHaveCount(0)
        await expect(board.getByRole('article', { name: '断网时暂存的项目' })).toBeVisible()
        await expect(page.getByRole('button', { name: '关闭提示：已新增项目' }).last()).toBeVisible()
        await expect(syncStatusAction(page, '待办未同步')).toBeVisible()
        expect(cloud.projects).toHaveLength(1)
        disconnected = false
        await page.evaluate(() => window.dispatchEvent(new Event('online')))
        await expect
            .poll(() => cloud.projects.map((project) => project.title))
            .toEqual(['离线编辑的项目', '断网时暂存的项目'])
        await expect(board.getByText('本机保存')).toHaveCount(0)
    },
)

test(
    'an empty local board downloads the account list and keeps it after reload',
    { tag: '@todos.sync' },
    async ({ page }) => {
        await page.route('**/api/v1/login', (route) =>
            route.fulfill({
                json: {
                    token: 'a'.repeat(43),
                    user: { id: 'member', username: 'reader', nickname: '读者', role: 'member' },
                },
            }),
        )
        await page.route('**/api/v1/project-todos', (route) => {
            expect(route.request().method()).toBe('GET')
            return route.fulfill({
                json: {
                    revision: 3,
                    projects: [{ id: 'cloud-project', title: '从云端下载的项目', archived: false, tasks: [] }],
                },
            })
        })
        await page.goto('/')
        await page.getByRole('button', { name: '账号登录', exact: true }).press('Enter')
        await page.getByLabel('用户名').fill('reader')
        await page.getByLabel('密码').fill('test-password')
        await page.getByRole('button', { name: '登录工作台' }).press('Enter')
        await expect(page.getByRole('dialog', { name: 'Aye App', exact: true })).toBeHidden()
        const open = page.getByRole('button', { name: '待办清单', exact: true })
        await open.press('Enter')
        const item = page.getByRole('article', { name: '从云端下载的项目', exact: true })
        await expect(item).toBeVisible()
        await expect(page.getByRole('dialog', { name: '待办清单数据冲突' })).toHaveCount(0)
        await page.reload()
        await open.press('Enter')
        await expect(page.getByText('本机保存')).toHaveCount(0)
        await expect(item).toBeVisible()
    },
)

test(
    'a concurrent local write keeps the signed-in task draft available for retry',
    { tag: '@todos.sync' },
    async ({ page, context }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        let cloud: ProjectBoard = {
            revision: 1,
            projects: [{ id: randomUUID(), title: '共享项目', archived: false, tasks: [] }],
        }
        await page.route('**/api/v1/project-todos', (route) => {
            if (route.request().method() === 'GET') return route.fulfill({ json: cloud })
            const { revision, command } = route.request().postDataJSON()
            expect(revision).toBe(cloud.revision)
            if (command.type === 'board.replace')
                cloud = { ...cloud, revision: revision + 1, projects: command.projects }
            else {
                expect(command.type).toBe('task.create')
                cloud.projects[0].tasks.push({
                    id: command.id,
                    title: command.title,
                    description: '',
                    dueDate: command.dueDate ?? null,
                    plan: command.plan,
                    completed: false,
                })
                cloud.revision++
            }
            return route.fulfill({ json: { status: 'saved', board: cloud } })
        })
        await page.goto('/')
        await signInForSync(page)
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        const fillTask = async (tab: Page, title: string) => {
            const column = tab.getByRole('article', { name: '共享项目' })
            await column.getByRole('button', { name: '添加待办' }).press('Enter')
            const capture = tab.getByRole('dialog', { name: '新增待办' })
            await capture.getByLabel('任务标题').fill(title)
            return capture
        }

        const draft = await fillTask(page, '保留的草稿')
        const other = await context.newPage()
        await other.goto('/')
        await other.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        await (await fillTask(other, '另一窗口的任务')).getByRole('button', { name: '保存' }).press('Enter')
        await expect(other.getByRole('button', { name: '另一窗口的任务', exact: true })).toBeVisible()
        await other.close()

        const saveDraft = draft.getByRole('button', { name: '保存' })
        await saveDraft.press('Enter')
        await expect(draft.getByRole('alert')).toContainText('项目板已更新')
        await expect(draft.getByLabel('任务标题')).toHaveValue('保留的草稿')
        await saveDraft.press('Enter')
        await expect(page.getByRole('button', { name: '保留的草稿', exact: true })).toBeVisible()
        await expect
            .poll(() => cloud.projects[0].tasks.map((task) => task.title))
            .toEqual(['另一窗口的任务', '保留的草稿'])
    },
)

test(
    'an existing oversized board can be shortened and synchronized while signed in',
    { tag: '@todos.sync' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        let cloud: ProjectBoard = { revision: 0, projects: [] }
        const project = {
            id: randomUUID(),
            title: '较大的本机清单',
            archived: false,
            tasks: [] as ProjectBoard['projects'][number]['tasks'],
        }
        const board: ProjectBoard = { revision: 1, projects: [project] }
        while (Buffer.byteLength(JSON.stringify(board)) <= 240 * 1024) {
            project.tasks.push({
                id: randomUUID(),
                title: `任务 ${project.tasks.length + 1}`,
                description: '测'.repeat(450),
                dueDate: null,
                completed: false,
            })
        }
        await page.route('**/api/v1/project-todos', (route) => {
            if (route.request().method() === 'GET') return route.fulfill({ json: cloud })
            const { revision, command } = route.request().postDataJSON()
            expect(command.type).toBe('board.replace')
            expect(revision).toBe(cloud.revision)
            cloud = { revision: revision + 1, projects: command.projects }
            expect(Buffer.byteLength(JSON.stringify(cloud))).toBeLessThanOrEqual(240 * 1024)
            return route.fulfill({ json: { status: 'saved', board: cloud } })
        })
        await page.goto('/')
        await page.evaluate(
            (snapshot) =>
                new Promise<void>((resolve, reject) => {
                    const open = indexedDB.open('aye.project-todos', 1)
                    open.onupgradeneeded = () => {
                        open.result.createObjectStore('boards')
                    }
                    open.onerror = () => reject(open.error)
                    open.onsuccess = () => {
                        const db = open.result
                        const tx = db.transaction('boards', 'readwrite')
                        tx.objectStore('boards').put(snapshot, 'local')
                        tx.oncomplete = () => {
                            db.close()
                            resolve()
                        }
                        tx.onabort = () => {
                            db.close()
                            reject(tx.error)
                        }
                    }
                }),
            board,
        )
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        const workspace = page.getByRole('region', { name: '待办清单', exact: true })
        const column = workspace.getByRole('article', { name: project.title, exact: true })
        await column.getByRole('button', { name: '添加待办' }).press('Enter')
        const capture = page.getByRole('dialog', { name: '新增待办' })
        const input = capture.getByLabel('任务标题')
        await input.fill('  ')
        await expect(capture.getByRole('button', { name: '保存' })).toBeDisabled()
        await input.fill('超过容量的新增任务')
        await capture.getByRole('button', { name: '保存' }).press('Enter')
        await expect(capture.getByRole('alert')).toContainText('清单超过 240 KiB')
        await expect(input).toHaveValue('超过容量的新增任务')
        await input.press('Escape')

        await signInForSync(page)
        await expect(workspace.getByText(/本机清单超过云端/)).toHaveCount(0)
        await expect(syncStatusAction(page, '待办未同步')).toBeVisible()
        await expect(workspace.getByText('本机保存')).toHaveCount(0)
        expect(cloud.projects).toEqual([])
        for (const name of ['任务 1', '任务 2']) {
            await column.getByRole('button', { name, exact: true }).press('Enter')
            const editor = page.getByRole('dialog', { name: '修改待办' })
            // 待办已有说明，打开时「更多设置」自动展开。
            await expect(moreSettings(editor)).toBeVisible()
            await editor.getByLabel('待办说明').clear()
            await editor.getByRole('button', { name: '保存' }).press('Enter')
            await expect(editor).toBeHidden()
        }
        await openSyncFromStatus(page, '待办未同步')
        await expect(checklistSyncPanel(page).getByRole('alert')).toContainText('本机清单超过云端 240 KiB 容量')
        await checklistSyncPanel(page).getByRole('button', { name: '重试同步' }).press('Enter')
        await expect.poll(() => cloud.revision).toBe(1)
        await page
            .getByRole('navigation', { name: '一级导航' })
            .getByRole('button', { name: '工作台', exact: true })
            .press('Enter')
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        await expect(workspace.getByRole('button', { name: '新增项目', exact: true }).first()).toBeEnabled()
        await expect(workspace.getByRole('alert')).toHaveCount(0)
        await expect(workspace.getByText('本机保存')).toHaveCount(0)
        await expect(column).toBeVisible()
        expect(cloud.projects[0].tasks).toHaveLength(project.tasks.length)
        expect(cloud.projects[0].tasks[0].description).toBe('')
    },
)

test(
    'the unified agenda and project cards edit the same task and preserve its plan after reload',
    { tag: ['@todo-agenda', '@todos.board', '@todos.editor'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.clock.setFixedTime(new Date(2026, 11, 6, 12))
        await page.goto('/')
        const entry = page.getByRole('button', { name: '待办清单', exact: true })
        await entry.press('Enter')
        const board = page.getByRole('region', { name: '待办清单', exact: true })
        const tabs = board.getByRole('radiogroup', { name: '清单视图' })
        const inbox = tabs.getByRole('radio', { name: '待办' })
        const projects = tabs.getByRole('radio', { name: '项目' })
        await board.getByRole('button', { name: '新增项目', exact: true }).first().click()
        const name = page.getByRole('dialog', { name: '新增项目' }).getByLabel('项目名称')
        await name.fill('版本发布')
        await name.press('Enter')
        await expect(name).toBeHidden()
        await projects.press('ArrowLeft')
        await expect(inbox).toBeFocused()
        const createInbox = board.getByRole('button', { name: '新增待办', exact: true }).first()
        await createInbox.press('Enter')
        const capture = board.getByRole('textbox', { name: '任务标题' })
        await expect(capture).toBeFocused()
        await capture.fill('验证安装包')
        await capture.press('Control+Enter')
        await expect(capture).toBeHidden()
        await expect(createInbox).toBeFocused()
        const task = board.getByRole('button', { name: '验证安装包', exact: true })
        await task.click()
        const editor = page.getByRole('dialog', { name: '修改待办' })
        await editor.getByLabel('待办日期', { exact: true }).fill('2026-12-06')
        await moreSettings(editor).press('Space')
        const projectPicker = editor.getByLabel('所属项目')
        await expect(projectPicker.getByRole('option', { name: '待办', exact: true })).toBeAttached()
        await projectPicker.selectOption({ label: '版本发布' })
        const check = editor.getByRole('textbox', { name: '新检查项' })
        await check.fill('运行测试')
        await check.press('Enter')
        await check.fill('安装并启动')
        await editor.getByRole('button', { name: '添加检查项' }).click()
        await editor.getByRole('checkbox', { name: '运行测试' }).check()
        await editor.getByLabel('关联链接').fill('https://example.org/release')
        await editor.getByRole('button', { name: '保存', exact: true }).click()
        await expect(editor).toBeHidden()
        await expect(task).toBeVisible()
        const scheduled = board.getByRole('region', { name: '最近' })
        await expect(scheduled.getByText('版本发布', { exact: true })).toBeVisible()
        await expect(scheduled.getByText('1/2', { exact: true })).toBeVisible()
        await expect(scheduled.locator('time[datetime="2026-12-06"]')).toHaveText('今天')
        await task.click()
        await expect(editor.locator('.task-more')).toHaveJSProperty('open', true)
        await expect(editor.getByRole('link', { name: '打开链接' })).toHaveAttribute(
            'href',
            'https://example.org/release',
        )
        await editor.getByRole('button', { name: '取消', exact: true }).click()
        const moveTomorrow = scheduled.getByRole('button', { name: '移到明天：验证安装包', exact: true })
        await expect(moveTomorrow.locator('svg')).toBeVisible()
        await expect(moveTomorrow).toHaveText('')
        await moveTomorrow.hover()
        await expect(page.getByRole('tooltip')).toHaveText('移到明天')
        await moveTomorrow.press('Enter')
        await expect(scheduled.locator('time')).toHaveAttribute('datetime', '2026-12-07')

        await page.reload()
        await entry.press('Enter')
        await expect(inbox).toBeChecked()
        await projects.press('Space')
        const column = board.getByRole('article', { name: '版本发布', exact: true })
        await expect(column.getByText('2026-12-07', { exact: true })).toBeVisible()
        await column.getByRole('button', { name: '验证安装包', exact: true }).click()
        await expect(editor.locator('.task-more')).toHaveJSProperty('open', true)
        await expect(editor.getByRole('checkbox', { name: '运行测试' })).toBeChecked()
        await expect(editor.getByLabel('待办日期', { exact: true })).toHaveValue('2026-12-07')
        await editor.getByRole('button', { name: '取消', exact: true }).click()
        await inbox.press('Space')
        await board.getByRole('button', { name: '新增待办', exact: true }).first().press('Enter')
        const addToday = board.getByRole('textbox', { name: '任务标题' })
        await addToday.fill('今天快速新增')
        await addToday.press('Control+Enter')
        await expect(scheduled.getByRole('button', { name: '今天快速新增', exact: true })).toBeVisible()
        await scheduled.getByRole('checkbox', { name: '完成任务：今天快速新增' }).press('Space')
        await expect(scheduled.getByRole('button', { name: '今天快速新增', exact: true })).toHaveCount(0)
        await expect(
            board.getByRole('region', { name: '已完成' }).getByRole('button', { name: '今天快速新增', exact: true }),
        ).toBeVisible()

        let cloud: ProjectBoard = { revision: 0, projects: [] }
        await page.route('**/api/v1/project-todos', (route) => {
            if (route.request().method() === 'GET') return route.fulfill({ json: cloud })
            const { revision, command } = route.request().postDataJSON()
            expect(revision).toBe(0)
            expect(command.type).toBe('board.replace')
            cloud = { ...cloud, revision: 1, projects: command.projects }
            return route.fulfill({ json: { status: 'saved', board: cloud } })
        })
        await signInForSync(page)
        await expect.poll(() => cloud.revision).toBe(1)
        expect(
            cloud.projects.flatMap((project) => project.tasks).find((task) => task.title === '今天快速新增')
                ?.completedOn,
        ).toBe('2026-12-06')
        const uploaded = cloud.projects.find((project) => project.title === '版本发布')?.tasks[0]
        expect(uploaded?.dueDate).toBe('2026-12-07')
        expect(uploaded?.plan).toMatchObject({
            link: 'https://example.org/release',
            checklist: [
                { title: '运行测试', completed: true },
                { title: '安装并启动', completed: false },
            ],
        })
    },
)

test(
    'groups all dates across the seven-day boundary and keeps keyboard focus on completion',
    { tag: ['@todo-agenda', '@todos.editor'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.clock.setFixedTime(new Date(2026, 11, 6, 12))
        await page.goto('/')
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        await page.getByRole('radio', { name: '待办', exact: true }).press('Space')
        const create = page.getByRole('button', { name: '新增待办', exact: true }).first()
        const editor = page.getByRole('dialog', { name: '新增待办' })
        const capture = editor.getByRole('textbox', { name: '任务标题' })
        const date = editor.getByLabel('待办日期', { exact: true })
        for (const [title, planned, group] of [
            ['更远', '2027-01-03', '更晚'],
            ['第二项', '2026-12-13', '最近'],
            ['无日期', '', '未排期'],
            ['下周', '2026-12-14', '更晚'],
            ['第一项', '2026-12-06', '最近'],
            ['已过期', '2026-12-04', '逾期'],
        ]) {
            await create.press('Enter')
            await expect(capture).toBeFocused()
            await expect(capture).toHaveValue('')
            await expect(date).toHaveValue('2026-12-06')
            await capture.fill(title)
            await date.fill(planned)
            await editor.getByRole('button', { name: '保存' }).press('Enter')
            await expect(editor).toBeHidden()
            await expect(create).toBeFocused()
            await expect(
                page
                    .getByRole('region', { name: group, exact: true })
                    .getByRole('button', { name: title, exact: true }),
            ).toBeVisible()
        }
        await expect(page.locator('.agenda-title')).toHaveText(['已过期', '第一项', '第二项', '下周', '更远', '无日期'])
        await expect(page.locator('.is-overdue .agenda-detail time')).toHaveText('逾期 2 天')
        const recent = page.getByRole('region', { name: '最近', exact: true })
        const toggle = recent.locator('.agenda-section-header')
        await expect(toggle.locator('.agenda-count')).toHaveText('2')
        await toggle.press('Space')
        await expect(toggle).toHaveAttribute('aria-expanded', 'false')
        await expect(recent.getByRole('list')).toBeHidden()
        await expect(toggle).toBeFocused()
        await expect(page.locator('.is-later .agenda-title')).toHaveCount(2)
        await toggle.press('Enter')
        await expect(toggle).toHaveAttribute('aria-expanded', 'true')
        await expect(recent.getByRole('listitem')).toHaveCount(2)
        const first = page.getByRole('checkbox', { name: '完成任务：第一项' })
        const second = page.getByRole('checkbox', { name: '完成任务：第二项' })
        await first.press('Space')
        await expect(second).toBeFocused()
        await page.keyboard.press('Space')
        await expect(page.getByRole('checkbox', { name: '完成任务：下周' })).toBeFocused()
        await expect(page.locator('.agenda-section h2 .agenda-section-label')).toHaveText([
            '逾期',
            '更晚',
            '未排期',
            '已完成',
        ])
        await expect(page.getByRole('region', { name: '已完成' }).getByRole('listitem')).toHaveCount(2)
        await page.clock.setFixedTime(new Date(2026, 11, 7, 12))
        await page.evaluate(() => window.dispatchEvent(new Event('focus')))
        await expect(page.getByRole('region', { name: '最近', exact: true })).toContainText('下周')
        await page.getByRole('checkbox', { name: '完成任务：下周' }).press('Space')
        const done = page.getByRole('region', { name: '已完成', exact: true })
        await expect(done.locator('.agenda-title').first()).toHaveText('下周')
    },
)

test(
    'quick scheduling in the todo inbox preserves task details',
    { tag: ['@todo-agenda', '@todos.editor'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.clock.setFixedTime(new Date(2026, 11, 6, 12))
        await page.goto('/')
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        await page.getByRole('radio', { name: '待办', exact: true }).press('Space')
        await page.getByRole('button', { name: '新增待办', exact: true }).first().press('Enter')
        const create = page.getByRole('dialog', { name: '新增待办' })
        const taskDate = create.getByLabel('待办日期', { exact: true })
        await expect(taskDate).toHaveValue('2026-12-06')
        await taskDate.clear()
        const capture = page.getByRole('textbox', { name: '任务标题' })
        await capture.fill('准备周会')
        await capture.press('Control+Enter')
        const title = page.getByRole('button', { name: '准备周会', exact: true })
        const editor = page.getByRole('dialog', { name: '修改待办' })
        await title.press('Enter')
        const more = moreSettings(editor)
        const description = editor.getByLabel('待办说明')
        await expect(description).toBeHidden()
        await more.press('Space')
        await expect(more).toBeFocused()
        await expect(description).toBeVisible()
        const link = editor.getByLabel('关联链接')
        await link.fill('invalid-url')
        await more.press('Enter')
        await expect(link).toBeHidden()
        await editor.getByRole('button', { name: '保存', exact: true }).press('Enter')
        await expect(link).toBeFocused()
        await link.clear()
        await expect(editor.getByLabel('待办日期', { exact: true })).toHaveValue('')
        await editor.getByLabel('待办日期', { exact: true }).fill('2026-12-09')
        await editor.getByLabel('待办说明').fill('准备议程')
        await editor.getByRole('textbox', { name: '新检查项' }).fill('发会议邀请')
        await editor.getByRole('button', { name: '添加检查项' }).press('Enter')
        await more.press('Enter')
        await expect(description).toBeHidden()
        await editor.getByRole('button', { name: '保存', exact: true }).press('Enter')
        await expect(editor).toBeHidden()
        const schedule = page.getByRole('button', { name: '安排今天：准备周会' })
        await expect(schedule).toHaveClass(/\bis-ghost\b/)
        await expect(schedule).toHaveText('')
        await title.focus()
        await page.keyboard.press('Tab')
        await expect(schedule).toBeFocused()
        await schedule.hover()
        await expect(page.getByRole('tooltip')).toHaveText('安排今天')
        await schedule.press('Enter')
        await expect(schedule).toHaveCount(0)
        await expect(title).toBeFocused()
        const card = page.getByRole('region', { name: '最近' })
        await expect(card.locator('time[datetime="2026-12-06"]')).toHaveText('今天')
        await card.getByRole('button', { name: '准备周会', exact: true }).press('Enter')
        await expect(editor.getByLabel('待办日期', { exact: true })).toHaveValue('2026-12-06')
        // 保存过说明和清单的待办再次打开时自动展开「更多设置」。
        await expect(editor.locator('.task-more')).toHaveJSProperty('open', true)
        await expect(description).toBeVisible()
        await expect(description).toHaveValue('准备议程')
        await expect(editor.getByRole('checkbox', { name: '发会议邀请' })).toBeVisible()
    },
)

test(
    'moving a task to tomorrow updates its single date immediately and restores focus',
    { tag: '@todo-agenda' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.clock.setFixedTime(new Date(2026, 11, 7, 12))
        await page.goto('/')
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        await page.getByRole('radio', { name: '待办', exact: true }).press('Space')
        const scheduled = page.getByRole('region', { name: '最近', exact: true })
        await page.getByRole('button', { name: '新增待办', exact: true }).first().press('Enter')
        const input = page.getByRole('textbox', { name: '任务标题' })
        await input.fill('核对清单')
        await input.press('Control+Enter')
        await expect(scheduled.locator('time')).toHaveAttribute('datetime', '2026-12-07')
        await expect(scheduled.locator('time')).toHaveText('今天')
        await scheduled.getByRole('button', { name: '移到明天：核对清单' }).press('Enter')
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(scheduled.getByRole('button', { name: '核对清单', exact: true })).toBeFocused()
        const tomorrow = scheduled
        await expect(tomorrow.getByRole('listitem')).toHaveCount(1)
        await expect(tomorrow.getByRole('button', { name: '核对清单', exact: true })).toBeVisible()
        await expect(tomorrow.locator('time')).toHaveAttribute('datetime', '2026-12-08')
        await expect(tomorrow.locator('time')).toHaveText('明天')
    },
)

test(
    'keeps the capture draft across project switches, shows future tasks and restores a deleted task',
    { tag: ['@todo-agenda', '@todos.editor'] },
    async ({ page }) => {
        await page.addInitScript(() => localStorage.setItem('aye.project-todos.view', 'today'))
        await page.setViewportSize(minimumViewport)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.clock.setFixedTime(new Date(2026, 11, 6, 12))
        await page.goto('/')
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        const inbox = page.getByRole('radio', { name: '待办', exact: true })
        const inboxDraft = page.getByRole('textbox', { name: '任务标题' })
        const createInbox = page.getByRole('button', { name: '新增待办', exact: true }).first()
        await expect(inbox).toBeChecked()
        await createInbox.press('Enter')
        await expect(inboxDraft).toHaveValue('')
        await inboxDraft.fill('安排浏览器验收')
        await inboxDraft.press('Escape')
        await page.getByRole('radio', { name: '项目' }).press('Space')
        await inbox.press('Space')
        await createInbox.press('Enter')
        await expect(inboxDraft).toHaveValue('安排浏览器验收')
        await inboxDraft.press('Control+Enter')
        const task = page.getByRole('button', { name: '安排浏览器验收', exact: true })
        await task.click()
        const editor = page.getByRole('dialog', { name: '修改待办' })
        await editor.getByLabel('待办日期', { exact: true }).fill('2026-12-12')
        await moreSettings(editor).press('Space')
        await editor.getByLabel('待办说明').fill('窄窗关键路径')
        await editor.getByRole('button', { name: '保存', exact: true }).click()
        await expect(editor).toBeHidden()
        await expect(
            page
                .getByRole('region', { name: '最近', exact: true })
                .getByRole('button', { name: '安排浏览器验收', exact: true }),
        ).toBeVisible()
        await task.click()
        await editor.getByRole('button', { name: '删除待办' }).click()
        await expect(page.getByRole('dialog', { name: '删除待办' }).getByRole('button', { name: '取消' })).toBeFocused()
        await page.getByRole('dialog', { name: '删除待办' }).getByRole('button', { name: '确认删除' }).press('Enter')
        await expect(task).toHaveCount(0)
        const undo = page.locator('.message-item:not([inert])').getByRole('button', { name: '撤销删除', exact: true })
        await expect(undo).toBeFocused()
        await undo.press('Enter')
        await expect(task).toBeFocused()
        await task.press('Enter')
        await editor.getByRole('button', { name: '删除待办' }).press('Enter')
        await page.getByRole('dialog', { name: '删除待办' }).getByRole('button', { name: '确认删除' }).press('Enter')
        await expect(undo).toBeFocused()
        await undo.press('Enter')
        await expect(task).toBeFocused()
        await expect(
            page
                .locator('.message-item')
                .getByRole('button', { name: '关闭提示：已恢复「安排浏览器验收」', exact: true })
                .last(),
        ).toBeVisible()
        await expect(inbox).toBeChecked()
        await expect(
            page
                .getByRole('region', { name: '最近', exact: true })
                .getByRole('button', { name: '安排浏览器验收', exact: true }),
        ).toBeVisible()
    },
)

test(
    'preserves an independently updated note when retrying a task title edit',
    { tag: '@todos.editor' },
    async ({ page }) => {
        let cloud: ProjectBoard = {
            revision: 1,
            projects: [
                {
                    id: randomUUID(),
                    title: '待发布',
                    archived: false,
                    tasks: [
                        { id: randomUUID(), title: '同步示例', description: '原说明', dueDate: null, completed: false },
                    ],
                },
            ],
        }
        const writes: ProjectTodoCommand[] = []
        await page.route('**/api/v1/project-todos', (route) => {
            if (route.request().method() === 'GET') return route.fulfill({ json: cloud })
            const { revision, command } = route.request().postDataJSON()
            if (revision !== cloud.revision) return route.fulfill({ json: { status: 'conflict', board: cloud } })
            writes.push(command)
            Object.assign(cloud.projects[0].tasks[0], {
                title: command.title,
                description: command.description,
                dueDate: command.dueDate,
            })
            cloud = { ...cloud, revision: cloud.revision + 1 }
            return route.fulfill({ json: { status: 'saved', board: cloud } })
        })
        await page.goto('/')
        await signInForSync(page)
        await page.getByRole('button', { name: '待办清单', exact: true }).click()
        await page.getByRole('button', { name: '同步示例', exact: true }).click()
        const editor = page.getByRole('dialog', { name: '修改待办' })
        await editor.getByLabel('任务标题').fill('本机改标题')
        cloud.projects[0].tasks[0].description = '另一端只改了说明'
        cloud = { ...cloud, revision: cloud.revision + 1 }
        const save = editor.getByRole('button', { name: '保存', exact: true })
        await save.click()
        await expect(editor).toBeHidden()
        await page.getByRole('button', { name: '继续编辑', exact: true }).click()
        await expect(editor.getByRole('alert')).toContainText('项目板已更新')
        await save.click()
        await expect(editor).toBeHidden()
        await expect(page.getByRole('button', { name: '关闭提示：已保存待办', exact: true })).toBeVisible()
        expect(writes).toHaveLength(1)
        expect(cloud.projects[0].tasks[0]).toMatchObject({ title: '本机改标题', description: '另一端只改了说明' })
    },
)

test('does not resurrect the last inbox task deleted while offline', { tag: '@todos.sync' }, async ({ page }) => {
    const inboxId = '00000000-0000-4000-8000-000000000001'
    const task = { id: randomUUID(), title: '误录任务', description: '', dueDate: null, completed: false }
    let cloud: ProjectBoard = {
        revision: 1,
        projects: [{ id: inboxId, title: '收件箱', archived: false, tasks: [task] }],
    }
    let rejectReads = false
    const writes: unknown[] = []
    await page.route('**/api/v1/project-todos', (route) => {
        if (route.request().method() === 'GET') {
            return rejectReads ? route.abort('internetdisconnected') : route.fulfill({ json: cloud })
        }
        const { revision, command } = route.request().postDataJSON()
        writes.push(command)
        expect(revision).toBe(1)
        expect(command).toEqual({ type: 'board.replace', projects: [] })
        cloud = { ...cloud, revision: 2, projects: command.projects }
        return route.fulfill({ json: { status: 'saved', board: cloud } })
    })
    await page.goto('/')
    await signInForSync(page)
    await page.getByRole('button', { name: '待办清单', exact: true }).click()
    await page.getByRole('radio', { name: '待办' }).press('Space')
    await expect(page.getByRole('button', { name: task.title, exact: true })).toBeVisible()
    const settingsNav = page.getByRole('button', { name: '设置', exact: true })
    rejectReads = true
    await settingsNav.click()
    await page
        .getByRole('navigation', { name: '设置二级导航' })
        .getByRole('button', { name: '账号', exact: true })
        .click()
    await page.getByRole('button', { name: '重新同步' }).click()
    await expect(checklistSyncPanel(page).getByRole('alert')).toContainText('继续在本机编辑')
    await page.getByRole('button', { name: '工作台', exact: true }).click()
    await page.getByRole('button', { name: '待办清单', exact: true }).click()
    await page.getByRole('button', { name: task.title, exact: true }).click()
    const editor = page.getByRole('dialog', { name: '修改待办' })
    await editor.getByRole('button', { name: '删除待办' }).click()
    await page.getByRole('dialog', { name: '删除待办' }).getByRole('button', { name: '确认删除' }).click()
    await expect(page.getByText('暂无待办')).toBeVisible()
    await openSyncFromStatus(page, '待办未同步')
    rejectReads = false
    await checklistSyncPanel(page).getByRole('button', { name: '重试同步' }).click()
    await expect.poll(() => writes.length).toBe(1)
    await page.getByRole('button', { name: '工作台', exact: true }).click()
    await page.getByRole('button', { name: '待办清单', exact: true }).click()
    await expect(page.getByText('暂无待办')).toBeVisible()
})

function checklistSyncPanel(page: Page) {
    return page.getByRole('region', { name: '数据同步', exact: true })
}

function syncStatusAction(page: Page, state: string) {
    return page.getByRole('button', { name: `${state}，打开清单同步设置`, exact: true })
}

async function openSyncFromStatus(page: Page, state: string) {
    const status = syncStatusAction(page, state)
    await expect(status).toBeVisible()
    await status.press('Enter')
    const account = page.getByRole('region', { name: '账号', exact: true })
    const sync = account.getByRole('region', { name: '数据同步', exact: true })
    await expect(sync).toBeVisible()
    await expect(sync).toBeFocused()
}

test(
    'keeps project capture drafts separate and confirms project deletion',
    { tag: ['@todos.board', '@todos.editor'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.clock.setFixedTime(new Date(2026, 11, 7, 12))
        await page.goto('/')
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        const addProject = page.getByRole('button', { name: '新增项目', exact: true }).first()
        const dialog = page.getByRole('dialog', { name: '新增项目' })
        const names = ['草稿项目甲', '草稿项目乙']
        const columns = names.map((name) => page.getByRole('article', { name }))
        const capture = page.getByRole('dialog', { name: '新增待办' })
        const input = capture.getByLabel('任务标题')
        const addButtons = columns.map((column) => column.getByRole('button', { name: '添加待办' }))
        for (const [index, name] of names.entries()) {
            await addProject.press('Enter')
            await expect(dialog.getByLabel('项目截止日期（可选）', { exact: true })).toHaveValue('2026-12-07')
            await dialog.getByLabel('项目名称').fill(name)
            await dialog.getByLabel('项目名称').press('Enter')
            await expect(dialog).toBeHidden()
            await expect(columns[index].getByText('截止 2026-12-07', { exact: true })).toBeVisible()
            await addButtons[index].press('Enter')
            await expect(input).toBeFocused()
            await expect(capture.getByLabel('待办日期', { exact: true })).toHaveValue('2026-12-07')
            await input.fill(`草稿 ${index + 1}`)
            await input.press('Escape')
            await expect(addButtons[index]).toBeFocused()
        }
        await page.getByRole('radio', { name: '待办', exact: true }).press('Space')
        await page.getByRole('radio', { name: '项目', exact: true }).press('Space')
        await expect(capture).toBeHidden()
        await addButtons[0].press('Enter')
        await expect(input).toHaveValue('草稿 1')
        await input.press('Escape')
        await addButtons[1].press('Enter')
        await expect(input).toHaveValue('草稿 2')
        await capture.getByRole('button', { name: '保存' }).press('Enter')
        await expect(capture).toBeHidden()
        await expect(addButtons[1]).toBeFocused()

        const task = columns[1].getByRole('button', { name: '草稿 2', exact: true })
        await task.press('Enter')
        const editor = page.getByRole('dialog', { name: '修改待办' })
        await expect(editor.getByLabel('待办日期', { exact: true })).toHaveValue('2026-12-07')
        await moreSettings(editor).press('Space')
        await editor.getByRole('button', { name: '删除待办' }).press('Enter')
        await page.getByRole('dialog', { name: '删除待办' }).getByRole('button', { name: '确认删除' }).press('Enter')
        const undo = page.locator('.message-item').getByRole('button', { name: '撤销删除', exact: true })
        await expect(undo).toBeFocused()
        await undo.press('Enter')
        await expect(task).toBeFocused()

        const menu = columns[1].getByRole('button', { name: /^项目操作：/ })
        const remove = columns[1].getByRole('button', { name: '删除项目' })
        const confirmation = page.getByRole('dialog', { name: '删除项目' })
        await menu.press('Enter')
        await remove.press('Enter')
        await expect(confirmation).toContainText('1 条待办')
        await expect(confirmation.getByRole('button', { name: '取消' })).toBeFocused()
        await confirmation.getByRole('button', { name: '取消' }).press('Enter')
        await expect(menu).toBeFocused()
        await menu.press('Enter')
        await remove.press('Enter')
        await confirmation.getByRole('button', { name: '确认删除' }).press('Enter')
        await expect(confirmation).toBeHidden()
        await expect(columns[1]).toHaveCount(0)
        await expect(page.getByRole('radio', { name: '项目', exact: true })).toBeFocused()
        await page.reload()
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        await expect(columns[0]).toBeVisible()
        await expect(columns[1]).toHaveCount(0)
    },
)

test(
    'adds a todo with project and date side by side, notes and link in one local write',
    { tag: '@todos.editor' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.clock.setFixedTime(new Date(2026, 11, 7, 12))
        await page.goto('/')
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        await page.getByRole('button', { name: '新增项目', exact: true }).first().press('Enter')
        const name = page.getByRole('dialog', { name: '新增项目' }).getByLabel('项目名称')
        const projectTitle = '发布计划 · 桌面端跨平台升级与回归验证'
        await name.fill(projectTitle)
        await name.press('Enter')
        await expect(name).toBeHidden()
        await page.getByRole('radio', { name: '待办', exact: true }).press('Space')
        await expect(page.getByRole('heading', { name: /12月7日.*星期一/ })).toHaveCount(0)
        const create = page.getByRole('button', { name: '新增待办', exact: true }).first()
        await create.press('Enter')
        const form = page.getByRole('dialog', { name: '新增待办' })
        const title = form.getByLabel('任务标题')
        const planned = form.getByLabel('待办日期', { exact: true })
        const link = form.getByLabel('关联链接', { exact: true })
        const save = form.getByRole('button', { name: '保存', exact: true })
        await expect(title).toBeFocused()
        await expect(planned).toHaveValue('2026-12-07')
        await title.fill('核对发布说明')
        const project = form.getByLabel('所属项目', { exact: true })
        await project.selectOption({ label: projectTitle })
        await expectProjectAndDateRow(form)
        await project.press('Tab')
        await expect(planned).toBeFocused()
        await form.locator('.task-more summary').press('Enter')
        await form.getByLabel('待办说明').fill('复核安装步骤和版本号。')
        await link.fill('file:///local')
        await save.press('Enter')
        await expect(form.getByText('请输入完整的 HTTP 或 HTTPS 链接。')).toBeVisible()
        await link.fill('https://example.org/release')
        await save.press('Enter')
        await expect(form).toBeHidden()
        await expect(create).toBeFocused()
        await expect(page.getByRole('button', { name: '关闭提示：已新增待办', exact: true })).toHaveCount(0)
        await page.reload()
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        await page.getByRole('button', { name: '核对发布说明', exact: true }).press('Enter')
        const editor = page.getByRole('dialog', { name: '修改待办' })
        await expect(editor.getByLabel('所属项目').locator('option:checked')).toHaveText(projectTitle)
        await expectProjectAndDateRow(editor)
        await expect(editor.getByLabel('待办日期', { exact: true })).toHaveValue('2026-12-07')
        await moreSettings(editor).press('Space')
        await expect(editor.getByLabel('待办说明')).toHaveValue('复核安装步骤和版本号。')
        await expect(editor.getByLabel('关联链接', { exact: true })).toHaveValue('https://example.org/release')
    },
)

test(
    'refreshes untouched capture dates across midnight without dropping explicit dates',
    { tag: '@todos.editor' },
    async ({ page }) => {
        await page.clock.setFixedTime(new Date(2026, 11, 7, 23, 50))
        await page.goto('/')
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        await page.getByRole('radio', { name: '待办', exact: true }).press('Space')
        const create = page.getByRole('button', { name: '新增待办', exact: true }).first()
        const dialog = page.getByRole('dialog', { name: '新增待办' })
        const title = dialog.getByLabel('任务标题')
        const date = dialog.getByLabel('待办日期', { exact: true })
        await create.press('Enter')
        await expect(date).toHaveValue('2026-12-07')
        await title.fill('跨天草稿')
        await title.press('Escape')
        await page.clock.setFixedTime(new Date(2026, 11, 8, 0, 10))
        await create.press('Enter')
        await expect(title).toHaveValue('跨天草稿')
        await expect(date).toHaveValue('2026-12-08')
        await date.fill('2026-12-12')
        await title.press('Escape')
        await page.clock.setFixedTime(new Date(2026, 11, 9, 0, 10))
        await create.press('Enter')
        await expect(date).toHaveValue('2026-12-12')
    },
)

test(
    'a slow upload leaves the board usable and later creates survive a failed upload and reload',
    { tag: '@todos.sync' },
    async ({ page }) => {
        const projectId = randomUUID()
        let cloud: ProjectBoard = {
            revision: 1,
            projects: [{ id: projectId, title: '本机优先项目', archived: false, tasks: [] }],
        }
        const uploads: string[][] = []
        let release!: () => void
        const firstUpload = new Promise<void>((resolve) => {
            release = resolve
        })
        let releaseRetry!: () => void
        const retryUpload = new Promise<void>((resolve) => {
            releaseRetry = resolve
        })
        let accepting = false
        await page.route('**/api/v1/project-todos', async (route) => {
            if (route.request().method() === 'GET') return route.fulfill({ json: cloud })
            const { command, revision } = route.request().postDataJSON()
            expect(command.type).toBe('board.replace')
            expect(revision).toBe(cloud.revision)
            uploads.push(command.projects[0].tasks.map((task: { title: string }) => task.title))
            if (uploads.length === 1) await firstUpload
            else if (!accepting) {
                if (uploads.length === 3) await retryUpload
                return route.fulfill({ status: 429, json: { error: '暂时限流' } })
            }
            cloud = { ...cloud, revision: revision + 1, projects: command.projects }
            return route.fulfill({ json: { status: 'saved', board: cloud } })
        })
        await page.goto('/')
        await signInForSync(page)
        await page.getByRole('button', { name: '待办清单', exact: true }).click()
        await page.getByRole('radio', { name: '项目', exact: true }).press('Space')
        const project = page.getByRole('article', { name: '本机优先项目' })
        const capture = page.getByRole('dialog', { name: '新增待办' })
        try {
            for (const title of ['第一条待办', '第二条待办']) {
                await project.getByRole('button', { name: '添加待办' }).click()
                await capture.getByLabel('任务标题').fill(title)
                await capture.getByRole('button', { name: '保存' }).click()
                await expect(capture).toBeHidden()
                await expect(project.getByRole('button', { name: title, exact: true })).toBeVisible()
            }
            await expect.poll(() => uploads).toEqual([['第一条待办']])
            await expect(page.getByRole('status').filter({ hasText: '待办已保存在本机，尚未同步' })).toHaveCount(0)
        } finally {
            release()
        }
        await expect(page.getByRole('status').filter({ hasText: '待办已保存在本机，尚未同步' })).toBeVisible()
        await expect(project.getByRole('button', { name: '第二条待办', exact: true })).toBeVisible()
        expect(uploads.slice(0, 2)).toEqual([['第一条待办'], ['第一条待办', '第二条待办']])
        try {
            await page.evaluate(() => window.dispatchEvent(new Event('online')))
            await expect.poll(() => uploads.length).toBe(3)
            await project.getByRole('button', { name: '添加待办' }).click()
            await capture.getByLabel('任务标题').fill('第三条待办')
            await capture.getByRole('button', { name: '保存' }).click()
            await expect(capture).toBeHidden()
            await expect(project.getByRole('button', { name: '第三条待办', exact: true })).toBeVisible()
        } finally {
            releaseRetry()
        }
        accepting = true
        await page.reload()
        await signInForSync(page)
        await page.getByRole('button', { name: '待办清单', exact: true }).click()
        await expect(project.getByRole('button', { name: '第三条待办', exact: true })).toBeVisible()
        await expect
            .poll(() => cloud.projects[0].tasks.map((task) => task.title))
            .toEqual(['第一条待办', '第二条待办', '第三条待办'])
    },
)

test(
    'detailed local capture preserves both copies on a conflicting cloud revision',
    { tag: ['@todos.editor', '@todos.sync'] },
    async ({ page }) => {
        const projectId = randomUUID()
        let cloud: ProjectBoard = {
            revision: 1,
            projects: [{ id: projectId, title: '原项目', archived: false, tasks: [] }],
        }
        let attempts = 0
        await page.route('**/api/v1/project-todos', (route) => {
            if (route.request().method() === 'GET') return route.fulfill({ json: cloud })
            const { revision, command } = route.request().postDataJSON() as {
                revision: number
                command: { type: 'board.replace'; projects: ProjectBoard['projects'] }
            }
            expect(command.type).toBe('board.replace')
            expect(revision).toBe(cloud.revision)
            const task = command.projects.at(-1)?.tasks[0]
            expect(task).toMatchObject({ title: '远程验收', description: '需要详细说明', dueDate: '2026-12-09' })
            attempts++
            cloud = { ...cloud, revision: 2, projects: [{ ...cloud.projects[0], title: '另一端已修改' }] }
            return route.fulfill({ json: { status: 'conflict', board: cloud } })
        })
        await page.goto('/')
        await signInForSync(page)
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        await page.getByRole('radio', { name: '待办', exact: true }).press('Space')
        const create = page.getByRole('button', { name: '新增待办', exact: true }).first()
        await expect(create).toBeEnabled()
        await create.press('Enter')
        const form = page.getByRole('dialog', { name: '新增待办' })
        const title = form.getByLabel('任务标题')
        await title.fill('远程验收')
        await form.locator('.task-more summary').press('Enter')
        await form.getByLabel('待办说明').fill('需要详细说明')
        await form.getByLabel('待办日期', { exact: true }).fill('2026-12-09')
        await title.press('Control+Enter')
        await expect(form).toBeHidden()
        await expect(page.getByRole('status').filter({ hasText: '待办已保存在本机，尚未同步' })).toBeVisible()
        await openSyncFromStatus(page, '同步待确认')
        const sync = checklistSyncPanel(page)
        for (const details of await sync.locator('summary').all()) await details.click()
        await expect(sync.getByText(/远程验收/)).toBeVisible()
        await expect(sync.getByText('另一端已修改', { exact: true })).toBeVisible()
        expect(attempts).toBe(1)
    },
)

test(
    'recovers lost project and task creation responses without sending duplicate commands',
    { tag: '@todos.sync' },
    async ({ page }) => {
        await page.clock.setFixedTime(new Date(2026, 11, 7, 12))
        const cloud: ProjectBoard = { revision: 0, projects: [] }
        const writes: string[] = []
        await page.route('**/api/v1/project-todos', (route) => {
            if (route.request().method() === 'GET') return route.fulfill({ json: cloud })
            const { command, revision } = route.request().postDataJSON() as {
                command: ProjectTodoCommand
                revision: number
            }
            expect(revision).toBe(cloud.revision)
            writes.push(command.type)
            const replacement = route.request().postDataJSON()
            if (command.type === 'project.create') {
                cloud.projects.push({
                    id: command.id,
                    title: command.title,
                    dueDate: command.dueDate,
                    archived: false,
                    tasks: [],
                })
            } else if (replacement.command.type === 'board.replace') {
                expect(replacement.command.projects[0].id).toBe(cloud.projects[0].id)
                cloud.projects = replacement.command.projects
            } else throw new Error(`Unexpected command: ${command.type}`)
            cloud.revision++
            return route.abort('connectionreset')
        })
        await page.goto('/')
        await signInForSync(page)
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        await page.getByRole('radio', { name: '项目', exact: true }).press('Space')
        await page.getByRole('button', { name: '新增项目', exact: true }).first().press('Enter')
        const newProject = page.getByRole('dialog', { name: '新增项目', exact: true })
        await newProject.getByLabel('项目名称').fill('云端已创建项目')
        await newProject.getByRole('button', { name: '保存', exact: true }).press('Enter')
        await expect(newProject).toBeHidden()
        const project = page.getByRole('article', { name: '云端已创建项目' })
        await project.getByRole('button', { name: '添加待办' }).press('Enter')
        const task = page.getByRole('dialog', { name: '新增待办' })
        await task.getByLabel('任务标题').fill('云端已创建待办')
        await task.getByRole('button', { name: '保存' }).press('Enter')
        await expect(task).toBeHidden()
        await expect(project.getByRole('button', { name: '云端已创建待办', exact: true })).toBeVisible()
        await expect.poll(() => writes).toEqual(['project.create', 'board.replace'])
        expect(cloud.revision).toBe(2)
    },
)

test(
    'signed-in edits and deletions update immediately while writes stay revision-checked',
    { tag: '@todos.sync' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const task = { id: randomUUID(), title: '原待办', description: '', dueDate: null, completed: false }
        const project = { id: randomUUID(), title: '原项目', archived: false, tasks: [task] }
        let cloud: ProjectBoard = { revision: 1, projects: [project] }
        const writes: { revision: number; command: ProjectTodoCommand }[] = []
        const hold = () => {
            let resolve!: (saved: boolean) => void
            const promise = new Promise<boolean>((done) => {
                resolve = done
            })
            return { promise, resolve }
        }
        let response = hold()
        await page.route('**/api/v1/project-todos', async (route) => {
            if (route.request().method() === 'GET') return route.fulfill({ json: cloud })
            const write = route.request().postDataJSON() as (typeof writes)[number]
            writes.push(write)
            if (!(await response.promise)) return route.fulfill({ status: 500, json: { message: '暂时无法保存' } })
            expect(write.revision).toBe(cloud.revision)
            const { command } = write
            if (command.type === 'task.edit') task.title = command.title
            else if (command.type === 'project.edit') project.title = command.title
            else if (command.type === 'task.delete') project.tasks = []
            else if (command.type === 'project.delete') cloud.projects = []
            else throw new Error(`Unexpected command: ${command.type}`)
            cloud = { ...cloud, revision: cloud.revision + 1 }
            return route.fulfill({ json: { status: 'saved', board: cloud } })
        })
        await page.goto('/')
        await signInForSync(page)
        const todos = page.getByRole('button', { name: '待办清单', exact: true })
        await todos.press('Enter')
        const taskEditor = page.getByRole('dialog', { name: '修改待办' })
        const original = page.getByRole('button', { name: '原待办', exact: true })
        const edited = page.getByRole('button', { name: '新待办', exact: true })
        const saveTask = taskEditor.getByRole('button', { name: '保存', exact: true })
        await original.press('Enter')
        await taskEditor.getByLabel('任务标题').fill('新待办')
        try {
            await saveTask.press('Enter')
            await expect(taskEditor).toBeHidden()
            await expect(edited).toBeVisible()
            await expect(original).toHaveCount(0)
            await expect.poll(() => writes.at(-1)?.command.type).toBe('task.edit')
            await expect(page.getByRole('button', { name: '关闭提示：已保存待办', exact: true })).toHaveCount(0)
        } finally {
            response.resolve(false)
        }
        await expect(original).toBeVisible()
        await page.getByRole('button', { name: '继续编辑', exact: true }).press('Enter')
        await expect(taskEditor.getByLabel('任务标题')).toHaveValue('新待办')
        response = hold()
        response.resolve(true)
        await saveTask.press('Enter')
        await expect(page.getByRole('button', { name: '关闭提示：已保存待办', exact: true })).toBeVisible()

        const column = page.getByRole('article', { name: '新项目', exact: true })
        const taskConfirm = page.getByRole('dialog', { name: '删除待办', exact: true })
        const projectConfirm = page.getByRole('dialog', { name: '删除项目', exact: true })
        await page.getByRole('button', { name: '项目操作：原项目' }).press('Enter')
        await page.getByRole('button', { name: '修改项目', exact: true }).press('Enter')
        const projectEditor = page.getByRole('dialog', { name: '项目设置' })
        await projectEditor.getByLabel('项目名称').fill('新项目')
        response = hold()
        try {
            await projectEditor.getByRole('button', { name: '保存', exact: true }).press('Enter')
            await expect(projectEditor).toBeHidden()
            await expect(column).toBeVisible()
            await expect.poll(() => writes.at(-1)?.command.type).toBe('project.edit')
        } finally {
            response.resolve(true)
        }
        await expect(edited).toBeEnabled()
        await edited.press('Enter')
        await taskEditor.getByRole('button', { name: '删除待办', exact: true }).press('Enter')
        response = hold()
        try {
            await taskConfirm.getByRole('button', { name: '确认删除', exact: true }).press('Enter')
            await expect(taskConfirm).toBeHidden()
            await expect(taskEditor).toBeHidden()
            await expect(edited).toHaveCount(0)
            await expect.poll(() => writes.at(-1)?.command.type).toBe('task.delete')
            await expect(page.getByRole('button', { name: '撤销删除', exact: true })).toHaveCount(0)
            await page.getByRole('radio', { name: '待办', exact: true }).focus()
        } finally {
            response.resolve(true)
        }
        await expect(page.getByRole('button', { name: '撤销删除', exact: true })).toBeVisible()
        await expect(page.getByRole('radio', { name: '待办', exact: true })).toBeFocused()
        await column.getByRole('button', { name: '项目操作：新项目' }).press('Enter')
        await column.getByRole('button', { name: '删除项目', exact: true }).press('Enter')
        response = hold()
        try {
            await projectConfirm.getByRole('button', { name: '确认删除', exact: true }).press('Enter')
            await expect(projectConfirm).toBeHidden()
            await expect(column).toHaveCount(0)
            await expect.poll(() => writes.at(-1)?.command.type).toBe('project.delete')
        } finally {
            response.resolve(false)
        }
        await expect(column).toBeVisible()
        await page.getByRole('button', { name: '重新确认', exact: true }).press('Enter')
        await expect(projectConfirm).toContainText('新项目')
        response = hold()
        response.resolve(true)
        await projectConfirm.getByRole('button', { name: '确认删除', exact: true }).press('Enter')
        await expect(page.getByRole('button', { name: '关闭提示：已删除项目', exact: true })).toBeVisible()
        await expect(column).toHaveCount(0)
        expect(writes.map(({ revision }) => revision)).toEqual([1, 1, 2, 3, 4, 4])
    },
)

for (const outcome of ['committed', 'not committed', 'different board'] as const) {
    test(`rechecks a task deletion whose response was lost: ${outcome}`, { tag: '@todos.sync' }, async ({ page }) => {
        const task = {
            id: randomUUID(),
            title: '待核对的待办',
            description: '撤销时须保留的说明',
            dueDate: null,
            completed: false,
        }
        const project = { id: randomUUID(), title: '同步项目', archived: false, tasks: [task] }
        const cloud: ProjectBoard = { revision: 1, projects: [project] }
        const writes: { revision: number; command: ProjectTodoCommand }[] = []
        await page.route('**/api/v1/project-todos', (route) => {
            if (route.request().method() === 'GET') return route.fulfill({ json: cloud })
            const write = route.request().postDataJSON() as (typeof writes)[number]
            writes.push(write)
            if (write.command.type === 'task.delete') {
                if (outcome !== 'not committed') {
                    cloud.revision++
                    project.tasks = []
                    if (outcome === 'different board') project.title = '另一端更新的项目'
                }
                return route.abort('connectionreset')
            }
            expect(write).toEqual({
                revision: 2,
                command: { type: 'task.restore', projectId: project.id, id: task.id, task, index: 0 },
            })
            cloud.revision++
            project.tasks = [task]
            return route.fulfill({ json: { status: 'saved', board: cloud } })
        })
        await page.goto('/')
        await signInForSync(page)
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        await page.getByRole('radio', { name: '项目', exact: true }).check()
        const title = page.getByRole('button', { name: task.title, exact: true })
        await expect(title).toBeEnabled()
        await title.press('Enter')
        await page
            .getByRole('dialog', { name: '修改待办' })
            .getByRole('button', { name: '删除待办', exact: true })
            .press('Enter')
        await page
            .getByRole('dialog', { name: '删除待办', exact: true })
            .getByRole('button', { name: '确认删除' })
            .press('Enter')
        const undo = page.getByRole('button', { name: '撤销删除', exact: true })
        const failure = page.getByRole('button', { name: /^关闭提示：未保存 ·/ })
        if (outcome === 'committed') {
            await expect(undo).toBeVisible()
            await expect(title).toHaveCount(0)
            await expect(failure).toHaveCount(0)
            await undo.press('Enter')
            await expect(title).toBeFocused()
            await expect(undo).toHaveCount(0)
            expect(writes.map(({ revision }) => revision)).toEqual([1, 2])
        } else {
            await expect(failure).toBeVisible()
            await expect(undo).toHaveCount(0)
            if (outcome === 'not committed') await expect(title).toBeEnabled()
            else await expect(page.getByRole('article', { name: '另一端更新的项目' })).toBeVisible()
            expect(writes.map(({ revision }) => revision)).toEqual([1])
        }
    })
}

for (const outcome of ['saved', 'failed'] as const) {
    test(
        `keeps the pending cloud order when returning to todos: ${outcome}`,
        { tag: '@todos.sync' },
        async ({ page }) => {
            await page.emulateMedia({ reducedMotion: 'reduce' })
            const first = { id: randomUUID(), title: '一号项目', archived: false, tasks: [] }
            const second = { id: randomUUID(), title: '二号项目', archived: false, tasks: [] }
            const cloud: ProjectBoard = { revision: 1, projects: [first, second] }
            const writes: { revision: number; command: ProjectTodoCommand }[] = []
            let releaseWrite!: () => void
            let releaseRead!: () => void
            let checking = false
            let heldRead = false
            const writeGate = new Promise<void>((resolve) => {
                releaseWrite = resolve
            })
            const readGate = new Promise<void>((resolve) => {
                releaseRead = resolve
            })
            await page.route('**/api/v1/project-todos', async (route) => {
                if (route.request().method() === 'GET') {
                    if (checking) {
                        heldRead = true
                        await readGate
                    }
                    return route.fulfill({ json: cloud })
                }
                writes.push(route.request().postDataJSON())
                await writeGate
                if (outcome === 'failed') {
                    checking = true
                    return route.abort('connectionreset')
                }
                cloud.revision++
                cloud.projects = [second, first]
                return route.fulfill({ json: { status: 'saved', board: cloud } })
            })
            await page.goto('/')
            await signInForSync(page)
            const navigation = page.getByRole('navigation', { name: '工作台二级导航' })
            const entry = navigation.getByRole('button', { name: '待办清单', exact: true })
            const headings = page
                .getByRole('region', { name: '待办清单', exact: true })
                .getByRole('article')
                .getByRole('heading')
            const firstColumn = page.getByRole('article', { name: first.title, exact: true })
            const handle = firstColumn.getByRole('heading', { name: first.title, exact: true })
            const busyIndicator = firstColumn.getByRole('button', { name: '添加待办' })
            const before = [first.title, second.title]
            const after = [second.title, first.title]
            await entry.press('Enter')
            await page.getByRole('radio', { name: '项目', exact: true }).check()
            await expect(busyIndicator).toBeEnabled()
            try {
                await handle.press('Space')
                await page.keyboard.press('ArrowRight')
                await page.keyboard.press('Space')
                await expect.poll(() => writes.length).toBe(1)
                expect(writes[0]).toEqual({ revision: 1, command: { type: 'project.reorder', id: first.id, index: 1 } })
                await expect(headings).toHaveText(after)
                await navigation.getByRole('button', { name: '首页', exact: true }).press('Enter')
                await expect(page.getByRole('region', { name: '首页', exact: true })).toBeVisible()
                await entry.press('Enter')
                await expect(headings).toHaveText(after)
                await expect(busyIndicator).toBeDisabled()
                releaseWrite()
                if (outcome === 'failed') {
                    await expect.poll(() => heldRead).toBe(true)
                    await expect(headings).toHaveText(after)
                }
            } finally {
                releaseWrite()
                releaseRead()
            }
            await expect(busyIndicator).toBeEnabled()
            await expect(headings).toHaveText(outcome === 'saved' ? after : before)
            const feedback = outcome === 'saved' ? /^关闭提示：已更新项目顺序$/ : /^关闭提示：顺序未保存 ·/
            await expect(page.getByRole('button', { name: feedback })).toBeVisible()
            expect(writes).toHaveLength(1)
        },
    )
}

for (const outcome of ['saved', 'conflict', 'failed'] as const) {
    test(
        `updates the signed-in completion before the response and handles ${outcome}`,
        { tag: ['@todo-agenda', '@todos.sync'] },
        async ({ page }) => {
            await page.emulateMedia({ reducedMotion: 'reduce' })
            await page.clock.setFixedTime(new Date(2026, 11, 7, 12))
            const projectId = '00000000-0000-4000-8000-000000000001'
            const task = { id: randomUUID(), title: '同步待办', description: '', dueDate: null, completed: false }
            const legacy = { ...task, id: randomUUID(), title: '旧版已完成待办', completed: true }
            let cloud: ProjectBoard = {
                revision: 1,
                projects: [{ id: projectId, title: '收件箱', archived: false, tasks: [task, legacy] }],
            }
            let command: ProjectTodoCommand | undefined
            let release!: () => void
            const response = new Promise<void>((resolve) => {
                release = resolve
            })
            await page.route('**/api/v1/project-todos', async (route) => {
                if (route.request().method() === 'GET') return route.fulfill({ json: cloud })
                command = route.request().postDataJSON().command
                await response
                if (outcome === 'failed') return route.fulfill({ status: 500, json: { message: '暂时无法保存' } })
                if (outcome === 'saved')
                    cloud.projects[0].tasks[0] = { ...task, completed: true, completedOn: '2026-12-07' }
                cloud = { ...cloud, revision: 2 }
                return route.fulfill({ json: { status: outcome, board: cloud } })
            })
            await page.goto('/')
            await signInForSync(page)
            await page.getByRole('button', { name: '待办清单', exact: true }).click()
            await page.getByRole('radio', { name: '待办', exact: true }).press('Space')
            const pending = page.getByRole('checkbox', { name: '完成任务：同步待办', exact: true })
            const completed = page.getByRole('checkbox', { name: '恢复任务：同步待办', exact: true })
            const completedSection = page.getByRole('region', { name: '已完成', exact: true })
            const date = completedSection.locator('time[datetime="2026-12-07"]')
            const success = page.getByRole('button', { name: '关闭提示：已完成待办', exact: true })
            await expect(completedSection.getByRole('button', { name: legacy.title, exact: true })).toBeVisible()
            await expect(completedSection.locator('time')).toHaveCount(0)
            try {
                await pending.press('Space')
                await expect
                    .poll(() => command)
                    .toEqual({
                        type: 'task.complete',
                        projectId,
                        id: task.id,
                        completed: true,
                        completedOn: '2026-12-07',
                    })
                await expect(completed).toBeChecked()
                await expect(completed).toBeFocused()
                await expect(date).toHaveText('完成于 2026-12-07')
                await expect(success).toHaveCount(0)
            } finally {
                release()
            }
            if (outcome === 'saved') {
                await expect(success).toBeVisible()
                await expect(completed).toBeFocused()
                await expect(date).toBeVisible()
            } else {
                await expect(pending).not.toBeChecked()
                await expect(pending).toBeFocused()
                await expect(date).toHaveCount(0)
                await expect(page.getByRole('button', { name: /^关闭提示：未保存/ })).toBeVisible()
                await expect(success).toHaveCount(0)
            }
        },
    )
}

test('persists a local completion date and clears it when reopened', { tag: '@todo-agenda' }, async ({ page }) => {
    await page.clock.setFixedTime(new Date(2026, 11, 7, 12))
    await page.goto('/')
    await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
    await page.getByRole('radio', { name: '待办', exact: true }).press('Space')
    await page.getByRole('button', { name: '新增待办', exact: true }).first().press('Enter')
    await page.getByLabel('任务标题').fill('本机待办')
    await page.getByLabel('任务标题').press('Control+Enter')
    await expect(page.getByRole('button', { name: '本机待办', exact: true })).toBeVisible()
    await page.getByRole('checkbox', { name: '完成任务：本机待办' }).press('Space')
    await expect(page.getByRole('button', { name: '关闭提示：已完成待办' })).toBeVisible()
    await page.reload()
    await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
    const date = page
        .getByRole('region', { name: '已完成', exact: true })
        .getByText('完成于 2026-12-07', { exact: true })
    await expect(date).toBeVisible()
    await page.getByRole('checkbox', { name: '恢复任务：本机待办' }).press('Space')
    await expect(page.getByRole('button', { name: '关闭提示：已恢复待办' })).toBeVisible()
    await expect(date).toHaveCount(0)
})

test(
    'creates, reloads and edits project details without widening a narrow column',
    { tag: '@todos.board' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        const nav = page.getByRole('button', { name: '待办清单', exact: true })
        await nav.press('Enter')
        await page.getByRole('button', { name: '新增项目', exact: true }).first().press('Enter')
        const create = page.getByRole('dialog', { name: '新增项目', exact: true })
        await expect(create.getByLabel('项目名称')).toBeFocused()
        await create.getByLabel('项目名称').fill('验收计划')
        await create.getByLabel('项目说明（可选）').fill('保留发布目标、检查范围和交接说明。')
        await create.getByLabel('项目截止日期（可选）', { exact: true }).fill('2026-12-30')
        await create.getByRole('button', { name: '保存', exact: true }).press('Enter')
        await expect(create).toBeHidden()
        const column = page.getByRole('article', { name: '验收计划', exact: true })
        const description = column.getByText('保留发布目标、检查范围和交接说明。', { exact: true })
        await expect(description).toBeVisible()
        await expect(column.locator('time[datetime="2026-12-30"]')).toHaveText('截止 2026-12-30')
        await page.reload()
        await nav.press('Enter')
        await expect(description).toBeVisible()
        await column.getByRole('button', { name: '项目操作：验收计划', exact: true }).press('Enter')
        await page.getByRole('button', { name: '修改项目', exact: true }).press('Enter')
        const settings = page.getByRole('dialog', { name: '项目设置', exact: true })
        await expect(settings.getByLabel('项目说明（可选）')).toHaveValue('保留发布目标、检查范围和交接说明。')
        await expect(settings.getByLabel('项目截止日期（可选）', { exact: true })).toHaveValue('2026-12-30')
        await settings.getByLabel('项目说明（可选）').fill('调整交接说明')
        await settings.getByLabel('项目截止日期（可选）', { exact: true }).clear()
        await settings.getByRole('button', { name: '保存', exact: true }).press('Enter')
        await expect(settings).toBeHidden()
        await expect(column.getByText('调整交接说明', { exact: true })).toBeVisible()
        await expect(column.locator('time')).toHaveCount(0)
        expect(await column.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
    },
)

test(
    'deletes and restores a completed inbox item without overwriting concurrent changes',
    { tag: ['@todo-agenda', '@todos.sync'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'nacre'))
        const inbox = {
            id: '00000000-0000-4000-8000-000000000001',
            title: '收件箱',
            archived: false,
            tasks: [
                {
                    id: randomUUID(),
                    title: '收件箱已完成待办',
                    description: '应随撤销恢复的说明',
                    dueDate: '2026-12-30',
                    completed: true,
                },
            ],
        }
        const project = { id: randomUUID(), title: '原项目名', archived: false, tasks: [] }
        let cloud: ProjectBoard = { revision: 1, projects: [inbox, project] }
        const commands: string[] = []
        await page.route('**/api/v1/project-todos', (route) => {
            if (route.request().method() === 'GET') return route.fulfill({ json: cloud })
            const { revision, command } = route.request().postDataJSON()
            commands.push(command.type)
            if (revision !== cloud.revision) return route.fulfill({ json: { status: 'conflict', board: cloud } })
            expect(command.projectId).toBe(inbox.id)
            expect(command.id).toBe(inbox.tasks[0].id)
            const remaining = cloud.projects.filter((item) => item.id !== inbox.id)
            if (command.type === 'task.restore') remaining.unshift({ ...inbox, tasks: [command.task] })
            cloud = { ...cloud, projects: remaining, revision: cloud.revision + 1 }
            return route.fulfill({ json: { status: 'saved', board: cloud } })
        })
        await page.goto('/')
        await signInForSync(page)
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        await page.getByRole('radio', { name: '待办', exact: true }).press('Space')
        await expect(page.getByRole('radio', { name: '代办', exact: true })).toHaveCount(0)
        const remove = page.getByRole('button', { name: '删除待办：收件箱已完成待办' })
        const dialog = page.getByRole('dialog', { name: '删除待办' })
        const confirm = dialog.getByRole('button', { name: '确认删除' })
        await expect(remove).toBeEnabled()
        const agenda = page.locator('.task-agenda')
        const agendaTop = () => agenda.evaluate((element) => element.getBoundingClientRect().top)
        const beforeDeletion = await agendaTop()
        await remove.press('Enter')
        await expect(dialog.getByRole('button', { name: '取消' })).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(remove).toBeFocused()
        await expect(remove).toHaveCSS('color', 'rgb(255, 184, 182)')
        await expect(remove.locator('path[stroke]').first()).toHaveCSS('stroke', /\/ 0\.72\)$/)
        expect(commands).toEqual([])
        await remove.press('Enter')
        cloud = { ...cloud, revision: 2, projects: [inbox, { ...project, title: '另一端已改名' }] }
        await confirm.press('Enter')
        await expect(dialog).toBeHidden()
        await page.getByRole('button', { name: '重新确认', exact: true }).press('Enter')
        await expect(dialog.getByRole('alert')).toContainText('项目板已更新')
        await confirm.press('Enter')
        await expect(dialog).toBeHidden()
        await expect(page.getByText('暂无待办', { exact: true })).toBeVisible()
        await expect.poll(() => cloud.projects.map((item) => item.title)).toEqual(['另一端已改名'])
        await expect.poll(agendaTop).toBe(beforeDeletion)
        const toast = page.locator('.message-item').filter({ hasText: '已删除「收件箱已完成待办」' })
        await expect(toast).toBeVisible()
        const undo = toast.getByRole('button', { name: '撤销删除', exact: true })
        await expect(page.getByRole('radio', { name: '待办', exact: true })).toBeFocused()
        cloud = { ...cloud, revision: cloud.revision + 1 }
        await undo.press('Enter')
        await expect(
            page.locator('.message-item').getByRole('button', { name: /关闭提示：未恢复 · 项目板已更新/ }),
        ).toBeVisible()
        await expect(undo).toBeFocused()
        await undo.press('Enter')
        await expect(
            page
                .getByRole('region', { name: '已完成', exact: true })
                .getByRole('button', { name: '收件箱已完成待办', exact: true }),
        ).toBeFocused()
        expect(cloud.projects.find((item) => item.id === inbox.id)).toEqual(inbox)
        expect(commands).toEqual(['task.delete', 'task.delete', 'task.restore', 'task.restore'])
    },
)

test(
    'refreshes completed tasks and project order in the background and keeps the toolbar stable',
    { tag: ['@todos.board', '@todos.sync'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const task = { id: randomUUID(), title: '远端同步待办', description: '', dueDate: null, completed: false }
        const project = { id: randomUUID(), title: '第一个项目', archived: false, tasks: [task] }
        const other = { id: randomUUID(), title: '第二个项目', archived: false, tasks: [] }
        let cloud: ProjectBoard = { revision: 1, projects: [project, other] }
        let releaseInitialRead = () => {}
        const initialRead = new Promise<void>((resolve) => {
            releaseInitialRead = resolve
        })
        await page.route('**/api/v1/project-todos', async (route) => {
            await initialRead
            await route.fulfill({ json: cloud })
        })
        await page.route('**/api/v1/habits/changes*', (route) =>
            route.fulfill({ json: { status: 'ready', revision: 0, reset: true, changes: [], nextOffset: null } }),
        )
        await page.goto('/')
        const check = page.waitForRequest(
            (request) => request.method() === 'GET' && request.url().endsWith('/project-todos'),
        )
        const announcement = page.locator('.workspace-toolbar .workspace-sync').getByRole('status')
        try {
            await signInForSync(page)
            await check
            for (const name of ['日历', '待办清单']) {
                await page.getByRole('button', { name, exact: true }).press('Enter')
                await expect(announcement).toHaveText('')
            }
        } finally {
            releaseInitialRead()
        }
        const status = page.locator('.workspace-sync-content')
        await expect(status).toHaveText('已同步')
        const toggle = page.getByRole('button', { name: '收起侧栏', exact: true })
        await toggle.press('Enter')
        const compactToggle = page.getByRole('button', { name: '展开侧栏', exact: true })
        await expect(compactToggle.locator('xpath=following-sibling::*[1]')).toHaveClass(/profile-entry/)
        await expect(compactToggle.locator('xpath=following-sibling::*[2]')).toHaveClass('workspace-sync')
        await page.keyboard.press('Tab')
        await expect(page.locator('.profile-entry.compact')).toBeFocused()
        const toggleBefore = await compactToggle.boundingBox()
        const centerY = async (target: typeof toggle) => {
            const box = await target.boundingBox()
            expect(box).not.toBeNull()
            return box!.y + box!.height / 2
        }
        expect(Math.abs((await centerY(compactToggle)) - (await centerY(status)))).toBeLessThan(1)
        expect(
            Math.abs((await centerY(status.locator('svg'))) - (await centerY(status.locator('.workspace-sync-text')))),
        ).toBeLessThan(1)
        await page.getByRole('radio', { name: '项目', exact: true }).press('Space')
        const workspace = page.getByRole('region', { name: '待办清单', exact: true })
        const headings = workspace.getByRole('article').getByRole('heading')
        await expect(headings).toHaveText([project.title, other.title])
        await expect(workspace.getByRole('checkbox', { name: `完成任务：${task.title}` })).toBeEnabled()
        cloud = {
            revision: 2,
            projects: [other, { ...project, tasks: [{ ...task, completed: true, completedOn: '2026-12-07' }] }],
        }
        await page.evaluate(() => window.dispatchEvent(new Event('focus')))
        await expect(headings).toHaveText([other.title, project.title])
        await expect(workspace.getByText('已完成 1 项')).toBeVisible()
        await expect(status).toHaveText('已同步')
        expect(await compactToggle.boundingBox()).toEqual(toggleBefore)
        await expect(status).toHaveCount(0, { timeout: 6_000 })
        expect(await compactToggle.boundingBox()).toEqual(toggleBefore)
    },
)

test(
    'the raised account sync panel reports partial failure and retries all data sets',
    { tag: ['@account', '@todos.sync', '@account.sync'] },
    async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        let projectReads = 0
        let habitReads = 0
        let habitAvailable = false
        let notesAvailable = false
        let notesReads = 0
        let bookmarksReads = 0
        await page.route('**/api/v1/project-todos', (route) => {
            projectReads++
            return route.fulfill({ json: { revision: 0, projects: [] } })
        })
        await page.route('**/api/v1/habits/changes*', (route) => {
            habitReads++
            return habitAvailable
                ? route.fulfill({
                      json: {
                          status: 'ready',
                          revision: 0,
                          reset: !new URL(route.request().url()).searchParams.has('since'),
                          changes: [],
                          nextOffset: null,
                      },
                  })
                : route.fulfill({ status: 503, json: { error: '习惯服务暂时不可用' } })
        })
        await page.route('**/api/v1/notes/catalog', (route) => {
            notesReads++
            return notesAvailable
                ? route.fulfill({ json: { revision: 0, entries: [] } })
                : route.fulfill({ status: 503, json: { error: '笔记服务暂时不可用' } })
        })
        await page.route('**/api/v1/bookmarks', (route) => {
            bookmarksReads++
            return route.fulfill({ json: { bookmarks: [] } })
        })
        await page.route('**/api/v1/logout', (route) => route.fulfill({ json: { ok: true } }))
        await page.goto('/')
        await page
            .getByRole('navigation', { name: '一级导航' })
            .getByRole('button', { name: '设置', exact: true })
            .press('Enter')
        const settingsNav = page.getByRole('navigation', { name: '设置二级导航' })
        await expect(settingsNav.getByRole('button')).toHaveText(['通用', '账号'])
        await settingsNav.getByRole('button', { name: '账号', exact: true }).press('Enter')
        const account = page.getByRole('region', { name: '账号', exact: true })
        const settings = account.getByRole('region', { name: '数据同步', exact: true })
        await expect(account.getByText('未登录', { exact: true })).toBeVisible()
        await expect(settings).toHaveCount(0)
        await expect(page.locator('.workspace-sync')).toHaveCount(0)

        await signInForSync(page)
        const identity = account.getByRole('region', { name: '登录信息' })
        const panels = account.locator('.surface-panel.is-raised')
        await expect(panels).toHaveCount(2)
        const identityPanel = account.getByRole('region', { name: '登录信息' })
        const syncPanel = settings.locator('.surface-panel.is-raised')
        await expect(syncPanel).toHaveCount(1)
        const panelFinish = (panel: typeof identityPanel) =>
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
        expect(await panelFinish(identityPanel)).toBe(await panelFinish(syncPanel))
        await expect(settings.getByRole('status')).toHaveText('未同步')
        await expect(settings.getByRole('alert')).toContainText('习惯服务暂时不可用')

        await page.setViewportSize(minimumViewport)
        const identityBox = (await identity.boundingBox())!
        const syncBox = (await settings.boundingBox())!
        expect(syncBox.x).toBeCloseTo(identityBox.x, 0)
        expect(syncBox.width).toBeCloseTo(identityBox.width, 0)
        expect(syncBox.y).toBeGreaterThan(identityBox.y + identityBox.height)
        expect(await settings.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)

        const beforeRetry = [projectReads, habitReads, notesReads, bookmarksReads]
        habitAvailable = true
        const rows = settings.getByRole('list', { name: '各项同步状态' })
        const notesRow = rows.getByRole('listitem').filter({ has: page.getByText('笔记', { exact: true }) })
        await settings.getByRole('button', { name: '重试同步' }).press('Enter')
        await expect(rows.getByRole('listitem').filter({ hasText: '清单与习惯' })).toContainText('已同步')
        await expect(notesRow.getByText('未同步', { exact: true })).toBeVisible()
        await expect(settings.getByRole('status')).toHaveText('未同步')
        await expect(settings.getByRole('alert')).toHaveCount(0)
        expect(projectReads).toBeGreaterThan(beforeRetry[0])
        expect(habitReads).toBeGreaterThan(beforeRetry[1])
        expect(notesReads).toBeGreaterThan(beforeRetry[2])
        expect(bookmarksReads).toBeGreaterThan(beforeRetry[3])

        notesAvailable = true
        await settings.getByRole('button', { name: '重试同步' }).press('Enter')
        await expect(notesRow.getByText('已同步', { exact: true })).toBeVisible()
        await expect(settings.getByRole('status')).toHaveText('已同步')
        await expect(settings.getByRole('button', { name: '重新同步' })).toBeFocused()

        await account.getByRole('button', { name: '退出登录' }).press('Enter')
        await expect(account.getByText('未登录', { exact: true })).toBeVisible()
        await expect(settings).toHaveCount(0)
        await expect(page.locator('.workspace-sync')).toHaveCount(0)
    },
)

for (const outcome of ['rate limited', 'non-JSON rate limit', 'verification rate limited', 'disconnected'] as const) {
    test(
        `handles a cloud completion that is ${outcome} without queuing rejected writes`,
        { tag: '@todos.sync' },
        async ({ page }) => {
            const projectId = '00000000-0000-4000-8000-000000000001'
            const task = { id: randomUUID(), title: '测试同步待办', description: '', dueDate: null, completed: false }
            let cloud: ProjectBoard = {
                revision: 1,
                projects: [{ id: projectId, title: '收件箱', archived: false, tasks: [task] }],
            }
            const disconnected = outcome === 'disconnected'
            await page.clock.setFixedTime(new Date(2026, 11, 31, 23, 59, 50))
            let failedWrite = false
            let recovered = false
            const writes: ProjectTodoCommand['type'][] = []
            await page.route('**/api/v1/project-todos', (route) => {
                if (route.request().method() === 'GET') {
                    if (failedWrite && !recovered) {
                        if (disconnected) return route.abort('internetdisconnected')
                        return route.fulfill({ status: 429, json: { error: '请求过于频繁，请稍后重试。' } })
                    }
                    return route.fulfill({ json: cloud })
                }
                const { command } = route.request().postDataJSON()
                writes.push(command.type)
                if (!recovered) {
                    failedWrite = true
                    if (disconnected || outcome === 'verification rate limited')
                        return route.abort('internetdisconnected')
                    if (outcome === 'non-JSON rate limit')
                        return route.fulfill({ status: 429, body: 'Too Many Requests' })
                    return route.fulfill({ status: 429, json: { error: '请求过于频繁，请稍后重试。' } })
                }
                expect(command.type).toBe('board.replace')
                cloud = { ...cloud, revision: 2, projects: command.projects }
                return route.fulfill({ json: { status: 'saved', board: cloud } })
            })
            await page.goto('/')
            await signInForSync(page)
            const openInbox = async () => {
                await page.getByRole('button', { name: '待办清单', exact: true }).click()
                await page.getByRole('radio', { name: '待办', exact: true }).press('Space')
            }
            await openInbox()
            const pending = page.getByRole('checkbox', { name: `完成任务：${task.title}`, exact: true })
            const completed = page.getByRole('checkbox', { name: `恢复任务：${task.title}`, exact: true })
            const success = page.getByRole('button', { name: '关闭提示：已完成待办', exact: true })
            await pending.press('Space')
            if (disconnected) {
                await expect(success).toBeVisible()
                await expect(completed).toBeChecked()
            } else {
                await expect(page.getByRole('button', { name: /^关闭提示：未保存/ })).toBeVisible()
                await expect(success).toHaveCount(0)
                await expect(completed).toHaveCount(0)
            }

            recovered = true
            // Reloading forces a fresh cloud/local reconciliation without relying on polling intervals.
            await page.clock.setFixedTime(new Date(2027, 0, 1, 0, 0, 10))
            await page.reload()
            await signInForSync(page)
            await openInbox()
            if (disconnected) await expect(completed).toBeChecked()
            else await expect(pending).not.toBeChecked()
            expect(writes).toEqual(disconnected ? ['task.complete', 'board.replace'] : ['task.complete'])
            expect(cloud.projects[0].tasks[0].completed).toBe(disconnected)
            expect(cloud.projects[0].tasks[0].completedOn).toBe(disconnected ? '2026-12-31' : undefined)
        },
    )
}

test(
    'desktop sign-in enables every sync module and automatic local backup by default while preserving opt-outs',
    { tag: ['@account', '@settings', '@bookmarks', '@todos.sync', '@account.sync'] },
    async ({ page }) => {
        await page.setViewportSize(minimumViewport)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const user = { id: 'fixture', username: 'owner', nickname: '测试用户', role: 'member' }
        const calls: string[] = []
        const settings: Record<string, boolean> = {}
        const objects = new Map<string, unknown>()
        const backups: { id: string; created: string }[] = []
        const exports: { modules: string[]; drafts: boolean }[] = []
        let failSync = false
        let selected = 'guest'
        await page.exposeFunction(
            'testWorkspace',
            (
                command: string,
                req: {
                    op: string
                    operation: string
                    origin: string
                    kind: string
                    mode: string
                    data: unknown
                    existingOnly: boolean
                    settings: Record<string, boolean>
                    body?: { inspect: boolean }
                    modules: string[]
                    drafts: boolean
                },
            ) => {
                if (command === 'request_aye_account') {
                    calls.push(req.operation)
                    if (req.operation === 'login') return { status: 200, data: { user, token: 'w'.repeat(43) } }
                    if (req.operation === 'readNotesCatalog') return { status: 200, data: { revision: 0, entries: [] } }
                    if (req.operation === 'readBookmarks') return { status: 200, data: { bookmarks: [] } }
                    if (req.operation === 'readReminders') return { status: 200, data: { revision: 0, rules: [] } }
                    if (req.operation === 'readHomeShortcuts') return { status: 200, data: { revision: 0, ids: null } }
                    if (req.operation === 'exchangeFantasy')
                        return { status: 200, data: { status: 'ready', through: 0, groups: [] } }
                    if (req.operation === 'watchFantasy') return new Promise(() => {})
                    if (req.operation === 'readHabitChanges')
                        return {
                            status: 200,
                            data: { status: 'ready', revision: 0, reset: true, nextOffset: null, changes: [] },
                        }
                    if (req.operation === 'exchangeTodos' && failSync) return { status: 404, data: {} }
                    if (req.operation === 'exchangeTodos')
                        return {
                            status: 200,
                            data: req.body?.inspect
                                ? { version: 1, tasks: 12, archives: 124, historyBytes: 80000 }
                                : { status: 'ready', through: 1, next: null, entries: [] },
                        }
                    return { status: 200, data: {} }
                }
                if (req.op === 'select') {
                    selected = req.mode === 'account' && !req.existingOnly ? 'account' : 'guest'
                    return {
                        id: selected,
                        lease: selected,
                        owner: selected === 'guest' ? null : JSON.stringify([req.origin, user.id]),
                        settings: selected === 'guest' ? {} : settings,
                    }
                }
                const key = selected + req.kind
                if (req.op === 'writeObject') {
                    objects.set(key, req.data)
                    return 1
                }
                if (req.op === 'readObject') return objects.has(key) ? { version: 1, data: objects.get(key) } : null
                if (req.op === 'board') return { revision: 0, projects: [] }
                if (req.op === 'spaces')
                    return {
                        choices: [{ id: 'guest', label: '' }],
                        backups: selected === 'guest' ? [] : backups,
                        modules: ['notes', 'bookmarks', 'habits'],
                        bytes: 10240,
                        tasks: selected === 'guest' ? 5 : 12,
                        archives: 14,
                        pending: selected === 'guest' ? 0 : 21,
                        downloaded: 0,
                    }
                if (req.op === 'snapshot' && selected === 'account')
                    backups.push({ id: 'one', created: '2026-11-01T08:00:00Z' })
                if (req.op === 'storedBackup') return { id: 'one' }
                if (req.op === 'inspectBackup') return { tasks: 12, archives: 14, modules: ['todos'] }
                if (req.op === 'export') {
                    exports.push({ modules: req.modules, drafts: req.drafts })
                    return { version: 1 }
                }
                if (req.op === 'archive') return 0
                if (req.op === 'preferences') {
                    Object.assign(settings, req.settings)
                    return settings
                }
                if (req.op === 'receive') return { changed: false }
                if (req.op === 'cursor') return { since: 0 }
                return null
            },
        )
        await page.addInitScript(() => {
            localStorage.setItem('aye.account.service-origin', 'https://test.invalid')
            localStorage.setItem(
                'aye.workbench.bookmarks',
                JSON.stringify([{ title: '旧版书签', url: 'https://example.org/' }]),
            )
            Object.assign(window, {
                isTauri: true,
                __TAURI_INTERNALS__: {
                    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
                    transformCallback: () => 1,
                    invoke: async (command: string, args: { request?: unknown; reply?: { status: string } }) =>
                        command === 'fantasy_sync'
                            ? args.reply?.status === 'start'
                                ? { pull: { since: 0 } }
                                : { status: 'done', since: 0 }
                            : ['workspace_data', 'request_aye_account'].includes(command)
                              ? Reflect.get(window, 'testWorkspace')(command, args.request)
                              : command === 'plugin:event|listen'
                                ? 1
                                : false,
                },
            })
        })
        await page.goto('/')
        await expect
            .poll(() => objects.get('guestbookmarks'))
            .toMatchObject({
                bookmarks: [],
                pending: [],
            })
        await page.getByRole('button', { name: '账号登录', exact: true }).first().click()
        const dialog = page.getByRole('dialog', { name: 'Aye App', exact: true })
        await dialog.getByLabel('用户名', { exact: true }).fill(user.username)
        await dialog.getByLabel('密码', { exact: true }).fill('fixture-password')
        await dialog.getByRole('button', { name: '登录工作台' }).press('Enter')
        await page.getByRole('button', { name: '我的账号：测试用户', exact: true }).first().click()
        const panel = page.getByRole('region', { name: '数据与同步' })
        const activeTasks = panel.getByRole('region', { name: '活动待办' })
        const sync = panel.getByRole('region', { name: '云端同步' })
        const backup = panel.getByRole('region', { name: '本机备份' })
        const syncOptions = sync.getByRole('button', { name: '同步设置' })
        const backupOptions = backup.getByRole('button', { name: '备份管理' })
        await expect(activeTasks).toContainText('12')
        await expect
            .poll(() => calls)
            .toEqual(
                expect.arrayContaining([
                    'login',
                    'readBookmarks',
                    'readHomeShortcuts',
                    'readNotesCatalog',
                    'readHabitChanges',
                    'exchangeTodos',
                ]),
            )
        await expect(sync.getByText('已开启 6/6 项')).toBeVisible()
        expect(objects.get('accountbookmarks')).toMatchObject({ bookmarks: [] })
        await panel.getByRole('button', { name: '返回本机空间' }).press('Enter')
        await expect(activeTasks).toContainText('5')
        await expect(syncOptions).toHaveCount(0)
        await expect(backupOptions).toHaveAttribute('aria-expanded', 'false')
        await expect(backup.getByRole('button', { name: '立即备份' })).toBeEnabled()
        await expect(backup.getByRole('button', { name: '导入备份' })).toBeHidden()
        await expect(panel.getByRole('switch', { name: '笔记' })).toHaveCount(0)
        await panel.getByRole('button', { name: '查看账号空间' }).press('Enter')
        await expect(panel.getByText(/云端有 12 条/)).toBeVisible()
        expect(selected).toBe('guest')
        await panel.getByRole('button', { name: '进入账号空间' }).click()
        await expect.poll(() => calls.filter((op) => op === 'exchangeTodos').length).toBeGreaterThanOrEqual(2)
        await expect(activeTasks).toContainText('12')
        await expect(syncOptions).toHaveAttribute('aria-expanded', 'false')
        await expect(sync.getByText('已开启 6/6 项')).toBeVisible()
        await expect(sync.getByText(/待上传 21 条/)).toBeVisible()
        await expect(backup.getByText(/备份仅包含已下载记录/)).toBeVisible()
        expect((await panel.boundingBox())!.height).toBeLessThan(600)
        const todoSwitch = sync.getByRole('switch', { name: '待办、日历与归档', exact: true })
        await expect(todoSwitch).toBeHidden()
        await sync.getByRole('button', { name: '暂停同步' }).press('Enter')
        await expect.poll(() => settings.paused).toBe(true)
        await expect(sync.getByText('已暂停')).toBeVisible()
        await syncOptions.press('Space')
        await expect(syncOptions).toHaveAttribute('aria-expanded', 'true')
        await expect(syncOptions).toBeFocused()
        await expect(todoSwitch).toBeChecked()
        await expect(todoSwitch).toBeDisabled()
        const workbenchSwitch = sync.getByRole('switch', { name: '工作台', exact: true })
        await expect(workbenchSwitch).toBeChecked()
        await expect(workbenchSwitch).toBeDisabled()
        await expect(sync.getByRole('switch', { name: '快捷入口', exact: true })).toHaveCount(0)
        await expect(sync.getByRole('switch', { name: '书签', exact: true })).toHaveCount(0)
        await expect(sync.getByText('书签、搜索引擎、快捷入口和导航状态')).toBeVisible()
        await expect(sync.getByText('若要同步单独设置的待办提醒日期', { exact: false })).toHaveCount(0)
        await expect(sync.getByRole('button', { name: '立即核对' })).toBeDisabled()
        const recent = sync.getByRole('radio', { name: '近三个月' })
        await expect(recent).toBeEnabled()
        await recent.press('Space')
        await expect.poll(() => settings.recentOnly).toBe(true)
        await backupOptions.press('Enter')
        await expect(backupOptions).toHaveAttribute('aria-expanded', 'true')
        const retention = backup.getByRole('radio', { name: '10 份' })
        await expect(retention).toBeEnabled()
        await retention.press('Space')
        await expect.poll(() => settings.tenBackups).toBe(true)
        const daily = backup.getByRole('switch', { name: '每天自动备份', exact: true })
        await expect(daily).toBeEnabled()
        await expect(daily).toBeChecked()
        await daily.press('Space')
        await expect.poll(() => settings.automaticBackup).toBe(false)
        await daily.press('Space')
        await expect.poll(() => settings.automaticBackup).toBe(true)
        const snapshot = backup.getByRole('button', { name: '立即备份' })
        await expect(snapshot).toBeEnabled()
        await snapshot.press('Enter')
        await expect.poll(() => backups.length).toBe(1)
        await expect(panel.getByRole('region', { name: '恢复点' })).toContainText('1')
        await backup.getByText('查看恢复点').press('Enter')
        await backup.getByRole('button', { name: /2026/ }).click()
        const preview = page.getByRole('dialog', { name: '导入备份' })
        await expect(preview.getByText(/活动清单 12 条/)).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(preview).toBeHidden()
        const openExport = backup.getByRole('button', { name: '导出备份' })
        const exportDialog = page.getByRole('dialog', { name: '导出备份' })
        await expect(panel.getByRole('checkbox')).toHaveCount(0)
        await openExport.press('Enter')
        await expect(exportDialog.getByText(/备份仅包含已下载记录/)).toBeVisible()
        await exportDialog.getByRole('checkbox', { name: '笔记' }).press('Space')
        await expect(exportDialog.getByRole('checkbox', { name: '包含草稿' })).toHaveCount(0)
        for (const name of ['待办、日历与归档', '习惯与打卡', '书签']) {
            await exportDialog.getByRole('checkbox', { name }).press('Space')
        }
        const save = exportDialog.getByRole('button', { name: '导出备份' })
        await expect(save).toBeDisabled()
        await expect(exportDialog.getByText(/备份仅包含已下载记录/)).toBeHidden()
        await exportDialog.getByRole('checkbox', { name: '书签' }).press('Space')
        const download = page.waitForEvent('download')
        await save.press('Enter')
        expect((await download).suggestedFilename()).toMatch(/^aye-workspace-.*\.json$/)
        await expect(exportDialog).toBeHidden()
        await expect(openExport).toBeFocused()
        expect(exports).toEqual([{ modules: ['bookmarks'], drafts: false }])
        await expect(todoSwitch).toBeChecked()
        for (const name of ['工作台', '习惯与打卡', '笔记', '闹钟提醒', '梦幻助手']) {
            await expect(sync.getByRole('switch', { name, exact: true })).toBeChecked()
        }
        expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 2)).toBe(true)
        const inColumns = () =>
            sync.evaluate((el) => {
                const [left, right] = [...el.querySelectorAll('.module-row')].map((item) =>
                    item.getBoundingClientRect(),
                )
                return left.right < right.left && Math.abs(left.top - right.top) < 3
            })
        await panel.evaluate((node) => {
            node.style.maxInlineSize = '580px'
        })
        expect(await inColumns()).toBe(false)
        await panel.evaluate((node) => {
            node.style.removeProperty('max-inline-size')
        })
        await page.setViewportSize({ width: 1440, height: 900 })
        await expect(page.getByRole('button', { name: '收起侧栏' })).toBeVisible()
        await expect.poll(inColumns).toBe(true)
        const details = panel.getByText('同步与备份说明', { exact: true })
        const anchor = await details.evaluate((el) => el.getBoundingClientRect().left)
        await details.press('Enter')
        await expect(panel.getByText(/本机默认保留最近 5 份恢复点/)).toBeVisible()
        expect(await details.evaluate((el) => el.getBoundingClientRect().left)).toBe(anchor)
        await details.press('Enter')
        failSync = true
        await sync.getByRole('button', { name: '恢复同步' }).click()
        await expect(todoSwitch).toBeEnabled()
        await syncOptions.click()
        await expect(todoSwitch).toBeHidden()
        await expect(sync.getByText(/待上传 21 条/)).toBeVisible()
        await expect(sync.getByRole('alert')).toContainText('当前服务尚未支持待办增量同步')
        failSync = false
        await sync.getByRole('button', { name: '立即核对' }).press('Enter')
        await expect(sync.getByRole('alert')).toBeHidden()
        await expect(syncOptions).toBeFocused()
        await expect(syncOptions).toHaveAttribute('aria-expanded', 'false')
        await expect(openExport).toBeVisible()
        await panel.getByRole('button', { name: '返回本机空间' }).click()
        await expect(activeTasks).toContainText('5')
        await expect(backupOptions).toHaveAttribute('aria-expanded', 'false')
        await expect(backup.locator('.backup-state').getByText('每天自动备份')).toBeVisible()
        expect(
            calls.every((op) =>
                [
                    'login',
                    'readBookmarks',
                    'readHomeShortcuts',
                    'readNotesCatalog',
                    'readReminders',
                    'readHabitChanges',
                    'exchangeTodos',
                    'exchangeFantasy',
                    'watchFantasy',
                ].includes(op),
            ),
        ).toBe(true)
        await panel.getByRole('button', { name: '查看账号空间' }).press('Enter')
        await panel.getByRole('button', { name: '进入账号空间' }).press('Enter')
        await syncOptions.press('Enter')
        const notes = sync.getByRole('switch', { name: '笔记', exact: true })
        await notes.press('Space')
        await expect(notes).not.toBeChecked()
        await workbenchSwitch.press('Space')
        await expect(workbenchSwitch).not.toBeChecked()
        await sync.getByRole('button', { name: '暂停同步' }).click()
        await expect.poll(() => settings.paused).toBe(true)
        await panel.getByRole('button', { name: '返回本机空间' }).click()
        await panel.getByRole('button', { name: '查看账号空间' }).press('Enter')
        const start = calls.length
        await panel.getByRole('button', { name: '进入账号空间' }).press('Enter')
        await expect(sync.getByText('已暂停')).toBeVisible()
        await syncOptions.press('Enter')
        await expect(notes).not.toBeChecked()
        expect(calls.slice(start)).toEqual([])
        await sync.getByRole('button', { name: '恢复同步' }).click()
        await expect(sync.getByText('已开启 4/6 项')).toBeVisible()
        expect(calls.slice(start)).not.toContain('readBookmarks')
        expect(calls.slice(start)).not.toContain('readHomeShortcuts')
        await workbenchSwitch.press('Space')
        await expect(sync.getByText('已开启 5/6 项')).toBeVisible()
        await expect.poll(() => calls.slice(start)).toContain('readBookmarks')
        await expect.poll(() => calls.slice(start)).toContain('readHomeShortcuts')
        expect(calls.slice(start)).not.toContain('readNotesCatalog')
    },
)

test(
    'every entry shares one task dialog with inset fields, a two-row title and collapsed details',
    { tag: ['@todos.editor', '@todo-agenda', '@todos.board'] },
    async ({ page }) => {
        await page.clock.setFixedTime(new Date(2026, 11, 7, 12))
        await page.goto('/')
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        const board = page.getByRole('region', { name: '待办清单', exact: true })
        const view = (name: string) => page.getByRole('radio', { name, exact: true }).press('Space')
        const create = board.getByRole('button', { name: '新增待办', exact: true }).first()
        const dialog = () => page.getByRole('dialog')
        const title = () => dialog().getByRole('textbox', { name: '任务标题' })
        await view('待办')

        // 待办：标题固定两行且不能拖动，其余内容收在「更多设置」里。
        await expect(create).toBeEnabled()
        await create.press('Enter')
        await expect(dialog()).toHaveAccessibleName('新增待办')
        await expect(title()).toBeFocused()
        await expect(title()).toHaveAttribute('rows', '2')
        await expect(title()).toHaveCSS('resize', 'none')
        await expect(dialog().locator('.task-more')).toHaveJSProperty('open', false)
        await expect(dialog().getByLabel('提醒时间', { exact: true })).toBeHidden()
        await expect(dialog().getByLabel('日期', { exact: true })).toBeHidden()
        // 表单左右各多留一段边距，两侧对称，输入框因此不贴着弹窗边缘。
        const insets = await dialog().evaluate((el) => {
            const body = el.querySelector('.zj-dialog-body')!
            const field = el.querySelector('.editor-form > .zj-field')!.getBoundingClientRect()
            const box = body.getBoundingClientRect()
            return {
                left: field.left - box.left,
                right: box.right - field.right,
                own: parseFloat(getComputedStyle(body).paddingLeft),
            }
        })
        expect(Math.abs(insets.left - insets.right)).toBeLessThan(1)
        expect(insets.left).toBeGreaterThan(insets.own + 16)
        // Ctrl+回车保存，回车只在标题里换行。
        await title().fill('统一弹窗')
        await dialog().locator('.task-more summary').press('Enter')
        await expect(dialog().getByLabel('日期', { exact: true })).toHaveValue('2026-12-07')
        await dialog().getByLabel('提醒时间', { exact: true }).fill('12:15')
        await dialog().locator('.task-more summary').press('Enter')
        await title().press('Control+Enter')
        await expect(dialog()).toBeHidden()
        const card = page.locator('.agenda-card').filter({ hasText: '统一弹窗' })
        await expect(card.locator('.reminder-time')).toHaveText('12:15')

        // 修改：标题是「修改待办」，待办已有提醒时自动展开。
        await card.locator('.agenda-title').press('Enter')
        await expect(dialog()).toHaveAccessibleName('修改待办')
        await expect(title()).toHaveValue('统一弹窗')
        await expect(dialog().locator('.task-more')).toHaveJSProperty('open', true)
        await expect(dialog().getByLabel('提醒时间', { exact: true })).toHaveValue('12:15')
        await expect(title()).toHaveAttribute('rows', '2')
        await dialog().getByRole('button', { name: '取消', exact: true }).press('Enter')
        await expect(dialog()).toBeHidden()

        // 没有任何详细内容的待办：修改时保持收起。
        await create.press('Enter')
        await title().fill('只有标题')
        await title().press('Control+Enter')
        await expect(dialog()).toBeHidden()
        await page.locator('.agenda-card').filter({ hasText: '只有标题' }).locator('.agenda-title').press('Enter')
        await expect(dialog().locator('.task-more')).toHaveJSProperty('open', false)
        await dialog().getByRole('button', { name: '取消', exact: true }).press('Enter')

        // 项目栏新增与待办、首页、日历共用弹窗。
        await view('项目')
        await board.getByRole('button', { name: '新增项目', exact: true }).first().press('Enter')
        const projectDialog = page.getByRole('dialog', { name: '新增项目' })
        await projectDialog.getByLabel('项目名称').fill('版本发布')
        await projectDialog.getByLabel('项目名称').press('Enter')
        await expect(projectDialog).toBeHidden()
        await page
            .getByRole('article', { name: '版本发布', exact: true })
            .getByRole('button', { name: '添加待办' })
            .press('Enter')
        await expect(dialog()).toHaveAccessibleName('新增待办')
        await expect(dialog().getByLabel('所属项目')).toHaveCount(0)
        await title().fill('项目里的待办')
        await title().press('Control+Enter')
        await expect(dialog()).toBeHidden()
        await expect(page.getByRole('article', { name: '版本发布', exact: true })).toContainText('项目里的待办')
    },
)
