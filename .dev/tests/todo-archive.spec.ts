import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { minimumViewport } from './fixtures/desktop-viewport'

import type { ProjectBoard } from '../../app/src/contracts/project-todos'
import { prepareProjectBoard, signInForSync } from './fixtures/project-board'

test.beforeEach(async ({ page }) => {
    await prepareProjectBoard(page)
})

test(
    'archive reader switches across pages and ignores stale details while charts reflect all records',
    { tag: '@todos.archive' },
    async ({ page }) => {
        await page.setViewportSize({ width: 1320, height: 900 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'cobalt'))
        const projects = ['Aye 开发', '日常生活', '学习计划', '运动健康', '个人创作'].map((title, i) => ({
            id: randomUUID(),
            title,
            count: [99, 63, 45, 36, 27][i]!,
        }))
        const titles = [
            '确认归档弹窗的交互细节',
            '整理书房并归类旧书',
            '整理这周的阅读笔记',
            '完成五公里轻松跑',
            '筛选城市漫步的照片',
            '验证浅色主题下的图表',
            '给阳台的绿植换盆',
            '学习数据可视化基础',
        ]
        const items = titles.map((title, i) => ({
            id: randomUUID(),
            title,
            projectId: projects[i % 5]!.id,
            projectTitle: projects[i % 5]!.title,
            completedOn: '2026-12-0' + (9 - i),
            archivedAt: '2026-12-14T12:00:00Z',
        }))
        const cloud: ProjectBoard = {
            revision: 1,
            projects: projects.map(({ id, title }) => ({ id, title, archived: false, tasks: [] })),
        }
        const months = [16, 31, 23, 36, 27, 21, 29, 18, 24, 12, 19, 14].map((count, i) => ({
            month: '2026-' + String(12 - i).padStart(2, '0'),
            count,
        }))
        const total = () => months.reduce((sum, item) => sum + item.count, 0)
        let release: () => void = () => {}
        const slow = new Promise<void>((resolve) => {
            release = resolve
        })
        let requested = false
        await page.route('**/api/v1/project-todos', (route) => route.fulfill({ json: cloud }))
        await page.route('**/api/v1/project-todos/archive/stats', (route) =>
            route.fulfill({ json: { total: total(), months, projects } }),
        )
        await page.route(/\/api\/v1\/project-todos\/archive(?:\?.*)?$/, (route) => {
            const index = Number(new URL(route.request().url()).searchParams.get('page'))
            return route.fulfill({
                json: {
                    page: index,
                    pageSize: items.length,
                    total: total(),
                    items: index
                        ? [{ ...items[0], id: '11111111-1111-4111-8111-111111111111', title: '第二页首条' }]
                        : items,
                },
            })
        })
        await page.route('**/api/v1/project-todos/archive/detail?*', async (route) => {
            const id = new URL(route.request().url()).searchParams.get('archiveId')
            const item = items.find((row) => row.id === id)
            if (item === items[1]) {
                requested = true
                await slow
            }
            return route.fulfill({
                json: {
                    task: {
                        id: randomUUID(),
                        title: item?.title ?? '第二页首条',
                        completed: true,
                        dueDate: '2026-12-07',
                        description:
                            item === items[0]
                                ? '已在桌面端逐项走查。保留原有快捷键，并记录窄窗口下需要关注的细节。'
                                : '详情 · ' + item?.title,
                        plan: {
                            link: null,
                            checklist: ['核对界面与设计稿', '检查键盘操作', '更新验收记录'].map((title) => ({
                                id: randomUUID(),
                                title,
                                completed: true,
                            })),
                        },
                    },
                },
            })
        })
        await page.goto('/')
        await signInForSync(page)
        await page.getByRole('button', { name: '待办清单', exact: true }).click()
        await page.locator('.page-heading').getByRole('button', { name: '归档', exact: true }).click()
        const dialog = page.getByRole('dialog', { name: '已完成归档' })
        await expect(dialog.locator('.surface-panel.is-raised')).toHaveCount(2)
        await expect(dialog.locator('.metric-card.is-plain')).toContainText('270')
        await expect(dialog.getByRole('navigation', { name: '已归档记录' })).toBeVisible()
        const detail = dialog.getByRole('complementary', { name: '待办详情' })
        const table = dialog.getByRole('table')
        await expect(detail).toHaveCount(0)
        const first = table.getByRole('button', { name: titles[0]! })
        await first.press('ArrowDown')
        await expect(table.getByRole('button', { name: titles[1]! })).toBeFocused()
        expect(requested).toBe(false)
        await first.click()
        await expect(detail.getByText('更新验收记录')).toBeVisible()
        await expect(detail).toHaveClass(/is-raised/)
        await detail.getByRole('button', { name: '收起详情' }).click()
        await expect(first).toBeFocused()
        await expect(detail).toHaveCount(0)
        await expect(dialog.getByRole('button', { name: '2026-09 · 36' })).toBeVisible()
        await expect(dialog.getByRole('button', { name: /Aye 开发.*99/ })).toBeVisible()
        await table.getByRole('button', { name: titles[1]! }).click()
        await expect.poll(() => requested).toBe(true)
        await page.keyboard.press('ArrowDown')
        await expect(detail.getByText('详情 · ' + titles[2])).toBeVisible()
        const late = page.waitForResponse((response) => response.url().includes(items[1]!.id))
        release()
        await late
        await expect(detail.getByText('详情 · ' + titles[2])).toBeVisible()
        await table.getByRole('button', { name: titles[7]! }).press('ArrowDown')
        await expect(detail.getByRole('heading', { name: '第二页首条' })).toBeVisible()
        await page.keyboard.press('ArrowUp')
        await expect(table.getByRole('button', { name: titles[7]! })).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(detail).toHaveCount(0)
        await expect(table.getByRole('button', { name: titles[7]! })).toBeFocused()
        await page.setViewportSize(minimumViewport)
        await expect(detail).toHaveCount(0)
        await expect(table.getByRole('button', { name: titles[0]! })).toBeVisible()
        expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
        months[0] = { month: '2026-12', count: 101 }
        months[11] = { month: '2025-12', count: 1 }
        projects.push(
            ...['旅行', '音乐', '摄影'].map((title, i) => ({ id: randomUUID(), title, count: [23, 21, 18][i]! })),
        )
        await dialog.press('Escape')
        await page.locator('.page-heading').getByRole('button', { name: '归档', exact: true }).click()
        // 鼠标停在「归档」按钮上时，弹窗盖上来会悬停到图表的某个点上，说明文字随之改变。
        await page.mouse.move(0, 0)
        await expect(dialog.getByText('每点最多 3 条')).toBeVisible()
        await expect(dialog.getByRole('listitem').filter({ hasText: '其他' })).toContainText('10')
        await expect(dialog.getByRole('button', { name: '2025-12 · 1' })).toBeVisible()
        const series = dialog.getByRole('list', { name: '按完成月份' })
        expect(await series.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
        await expect(dialog.getByRole('button', { name: '下一页' })).toBeInViewport()
    },
)

test(
    'archives completed tasks, reads history by page, and restores the original task',
    { tag: ['@todos.archive', '@calendar'] },
    async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.clock.setFixedTime(new Date(2026, 11, 7, 12))
        const projectId = randomUUID()
        const archiveId = randomUUID()
        const task = {
            id: randomUUID(),
            title: '整理归档报告',
            description: '第二页的任务详情',
            completed: true,
            completedOn: '2026-12-07',
            dueDate: '2026-12-08',
            plan: {
                checklist: [{ id: randomUUID(), title: '检查附件', completed: true }],
                link: 'https://example.com/',
            },
        }
        let cloud: ProjectBoard = {
            revision: 1,
            projects: [{ id: projectId, title: '测试项目', archived: false, tasks: [task] }],
        }
        const entry = {
            id: archiveId,
            projectId,
            projectTitle: '测试项目',
            title: task.title,
            completedOn: task.completedOn,
            archivedAt: '2026-12-07T12:00:00Z',
        }
        let archived = false
        let archiveAttempts = 0
        let detailReads = 0
        const queries: URLSearchParams[] = []
        await page.route('**/api/v1/project-todos', (route) => route.fulfill({ json: cloud }))
        await page.route(/\/api\/v1\/project-todos\/archive(?:\?.*)?$/, (route) => {
            if (route.request().method() === 'POST') {
                expect(route.request().postDataJSON()).toEqual({ revision: 1, scope: 'olderThanWeek' })
                if (++archiveAttempts === 1) {
                    return route.fulfill({ status: 503, json: { code: 'service_unavailable' } })
                }
                archived = true
                cloud = {
                    ...cloud,
                    revision: 2,
                    projects: cloud.projects.map((project) => ({ ...project, tasks: [] })),
                }
                return route.fulfill({ json: { status: 'saved', board: cloud, archived: 1 } })
            }
            const params = new URL(route.request().url()).searchParams
            queries.push(params)
            const search = params.get('search')
            const index = Number(params.get('page'))
            const other = { ...entry, id: randomUUID(), title: '较新的其他历史' }
            const result = search || params.has('projectId') ? [entry] : [other, ...(archived ? [entry] : [])]
            return route.fulfill({
                json: {
                    page: Math.min(index, result.length - 1),
                    pageSize: 1,
                    total: result.length,
                    items: result.slice(Math.min(index, result.length - 1), Math.min(index, result.length - 1) + 1),
                },
            })
        })
        await page.route('**/api/v1/project-todos/archive/stats', (route) =>
            route.fulfill({
                json: {
                    total: archived ? 2 : 1,
                    months: [{ month: '2026-12', count: archived ? 2 : 1 }],
                    projects: [{ id: projectId, title: '测试项目', count: archived ? 2 : 1 }],
                },
            }),
        )
        await page.route('**/api/v1/project-todos/archive/detail?*', (route) => {
            const id = new URL(route.request().url()).searchParams.get('archiveId')
            if (id !== archiveId) return route.fulfill({ json: { task: { ...task, description: '默认读取首条详情' } } })
            detailReads++
            return route.fulfill({ json: { task } })
        })
        await page.route('**/api/v1/project-todos/archive/restore', (route) => {
            expect(route.request().postDataJSON()).toEqual({ revision: 2, archiveId })
            archived = false
            cloud = {
                ...cloud,
                revision: 3,
                projects: cloud.projects.map((project) => ({ ...project, tasks: [task] })),
            }
            return route.fulfill({ json: { status: 'saved', board: cloud } })
        })
        await page.goto('/')
        await signInForSync(page)
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        await page.getByRole('radio', { name: '项目', exact: true }).press('Space')
        const completed = page.getByRole('article', { name: '测试项目' }).locator('summary')
        await completed.press('Enter')
        const activeRow = page.getByRole('button', { name: task.title, exact: true })
        await expect(activeRow).toBeVisible()
        const opener = page.getByRole('button', { name: '归档', exact: true })
        await opener.press('Enter')
        const dialog = page.getByRole('dialog', { name: '已完成归档' })
        const overview = dialog.getByRole('region', { name: '已归档待办统计' })
        const history = dialog.getByRole('region', { name: '已归档记录' })
        const table = history.getByRole('table')
        const search = history.getByRole('searchbox', { name: '搜索归档待办' })
        const confirmation = page.getByRole('dialog', { name: '归档待办', exact: true })
        const archiveButton = confirmation.getByRole('button', { name: '确认归档' })
        const range = confirmation.getByLabel('归档范围')
        await expect(table.getByRole('columnheader')).toHaveText(['待办', '原项目', '完成日期'])
        await expect(dialog.getByRole('complementary')).toHaveCount(0)
        expect((await dialog.boundingBox())!.width).toBeGreaterThan(1000)
        await expect(overview.getByRole('list', { name: '按原项目' })).toBeVisible()
        await overview.getByRole('button', { name: '开始归档' }).click()
        await expect(range).toHaveValue('olderThanMonth')
        await range.selectOption('all')
        await confirmation.getByRole('button', { name: '取消' }).click()
        await expect(overview.getByLabel('归档范围')).toHaveValue('olderThanMonth')
        expect(archiveAttempts).toBe(0)
        await overview.getByRole('button', { name: '2026-12 · 1' }).click()
        await expect.poll(() => queries.at(-1)?.get('month')).toBe('2026-12')
        await history.getByRole('button', { name: '清除筛选' }).click()
        await expect.poll(() => queries.at(-1)?.has('month')).toBe(false)
        const searchWidth = (await search.boundingBox())!.width
        expect(searchWidth).toBeLessThan((await table.boundingBox())!.width / 2)
        await page.setViewportSize(minimumViewport)
        expect((await search.boundingBox())!.width).toBeCloseTo(searchWidth, 0)
        expect(await dialog.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(minimumViewport.width)
        const openArchive = overview.getByRole('button', { name: '开始归档' })
        await openArchive.click()
        await expect(range).toHaveValue('olderThanMonth')
        await range.selectOption('olderThanWeek')
        await archiveButton.press('Enter')
        await expect(dialog.getByRole('alert')).toHaveText('服务暂不可用')
        await expect(table.getByText('较新的其他历史')).toBeVisible()
        await openArchive.click()
        await expect(range).toHaveValue('olderThanWeek')
        await archiveButton.press('Enter')
        await expect(dialog.getByRole('status').filter({ hasText: '已归档 1 条' })).toBeVisible()
        await dialog.getByRole('button', { name: '下一页' }).click()
        await expect(dialog.getByRole('button', { name: '第 2 页', exact: true })).toHaveAttribute(
            'aria-current',
            'page',
        )
        expect(detailReads).toBe(0)
        await dialog.getByRole('button', { name: task.title, exact: true }).press('Enter')
        const details = dialog.getByRole('complementary', { name: '待办详情' })
        await expect(details.getByText(task.description)).toBeVisible()
        await expect(details.getByText('检查附件', { exact: true })).toBeVisible()
        await expect(details.getByRole('link', { name: '打开链接' })).toHaveAttribute('href', 'https://example.com/')
        await details.press('Escape')
        await expect(table.getByRole('button', { name: task.title })).toBeFocused()
        await dialog.getByRole('button', { name: /测试项目\s+2/ }).click()
        await expect.poll(() => queries.at(-1)?.get('projectId')).toBe(projectId)
        await search.fill('报告')
        await expect.poll(() => queries.at(-1)?.get('search')).toBe('报告')
        await dialog.getByRole('button', { name: '关闭弹窗' }).press('Enter')
        await expect(opener).toBeFocused()
        await expect(completed).toHaveCount(0)
        await opener.press('Enter')
        await dialog.getByRole('button', { name: '下一页' }).click()
        await table.getByRole('button', { name: task.title, exact: true }).click()
        await details.getByRole('button', { name: '恢复到清单' }).click()
        await expect(dialog.getByText('待办已恢复到活动清单。')).toBeVisible()
        await expect(table.getByRole('button', { name: '较新的其他历史' })).toBeFocused()
        await expect(dialog.getByRole('button', { name: task.title })).toHaveCount(0)
        await dialog.getByRole('button', { name: '关闭弹窗' }).press('Enter')
        await completed.press('Enter')
        await expect(activeRow).toBeVisible()
        // 归档入口只在待办清单的标题行，日历不再提供。
        await page.getByRole('button', { name: '日历', exact: true }).press('Enter')
        await expect(page.locator('.page-heading').getByRole('button', { name: '归档', exact: true })).toHaveCount(0)
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
    },
)

async function desktopArchive(
    page: Page,
    handle: (request: {
        op: string
        scope: string
        expected?: number
        query?: { page: number; search: string }
    }) => unknown,
) {
    await page.exposeFunction('testWorkspace', handle)
    await page.addInitScript(() => {
        Object.assign(window, {
            isTauri: true,
            __TAURI_INTERNALS__: {
                metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
                transformCallback: () => 1,
                invoke: async (command: string, args: { request: unknown }) =>
                    command === 'workspace_data'
                        ? Reflect.get(window, 'testWorkspace')(args.request)
                        : command === 'plugin:event|listen'
                          ? 1
                          : false,
            },
        })
    })
    await page.goto('/')
    const open = page.locator('.page-heading').getByRole('button', { name: '归档', exact: true })
    await page.getByRole('button', { name: '待办清单', exact: true }).click()
    await open.click()
    return { open, dialog: page.getByRole('dialog', { name: '已完成归档' }) }
}

test(
    'an automatic archive on window focus preserves the current row, details and scroll position',
    { tag: ['@todos.archive', '@calendar'] },
    async ({ page }) => {
        await page.clock.setFixedTime(new Date('2026-12-01T10:00:00Z'))
        const projectId = randomUUID()
        const items = Array.from({ length: 25 }, (_, index) => ({
            id: randomUUID(),
            title: '旧记录 ' + index,
            projectId,
            projectTitle: '项目',
            archivedAt: '2026-05-01T12:00:00Z',
        }))
        let total = 25
        let nextDay = false
        let releaseStats!: () => void
        const slowStats = new Promise<void>((resolve) => {
            releaseStats = resolve
        })
        const { dialog } = await desktopArchive(page, ({ op }) => {
            if (op === 'select') return { id: 'guest', owner: null, lease: 'one', settings: {} }
            if (op === 'board') return { revision: 1, projects: [] }
            if (op === 'stats')
                return (total === 25 ? Promise.resolve() : slowStats).then(() => ({ total, months: [], projects: [] }))
            if (op === 'history') return { revision: total, page: 0, pageSize: 25, total, items }
            if (op === 'detail')
                return {
                    id: items[19].id,
                    title: items[19].title,
                    completed: true,
                    dueDate: null,
                    description: '正在阅读的详情',
                }
            if (op === 'archive' && nextDay) {
                total++
                nextDay = false
                return 1
            }
            if (op === 'archive') return 0
            return null
        })
        await page.setViewportSize(minimumViewport)
        const row = dialog.getByRole('button', { name: items[19].title, exact: true })
        await row.click()
        await expect(dialog.getByText('正在阅读的详情')).toBeVisible()
        const scroll = dialog.locator('.archive-scroll')
        const before = await scroll.evaluate((el) => el.scrollTop)
        expect(before).toBeGreaterThan(0)
        nextDay = true
        await page.clock.setFixedTime(new Date('2026-12-02T10:00:00Z'))
        await page.evaluate(() => window.dispatchEvent(new Event('focus')))
        await expect(dialog.getByRole('navigation', { name: '已归档记录' })).toBeVisible()
        await expect(row).toBeFocused()
        await expect(dialog.getByText('正在阅读的详情')).toBeVisible()
        expect(await scroll.evaluate((el) => el.scrollTop)).toBe(before)
        await expect(dialog.getByText('暂无统计数据')).toBeVisible()
        releaseStats()
        await expect(dialog.locator('.metric-card')).toContainText('26')
    },
)

test(
    'a background update waits for a keyboard page change in the archive',
    { tag: ['@todos.archive', '@calendar'] },
    async ({ page }) => {
        await page.clock.setFixedTime(new Date('2026-12-01T10:00:00Z'))
        const items = ['第一条', '第二条', '第三条'].map((title) => ({
            id: randomUUID(),
            title,
            projectId: 'project',
            projectTitle: '项目',
            archivedAt: '2026-05-01T12:00:00Z',
        }))
        let total = 2
        let release!: () => void
        const pending = new Promise<void>((resolve) => {
            release = resolve
        })
        const reads: number[] = []
        const { dialog } = await desktopArchive(page, async ({ op, query }) => {
            if (op === 'select') return { id: 'guest', owner: null, lease: 'one', settings: {} }
            if (op === 'board') return { revision: 1, projects: [] }
            if (op === 'stats') return { total, months: [], projects: [] }
            if (op === 'history' && query) {
                const result = { revision: total, page: query.page, pageSize: 1, total, items: [items[query.page]] }
                reads.push(query.page)
                if (query.page === 1) await pending
                return result
            }
            if (op === 'archive' && reads.length === 2) {
                total = 3
                return 1
            }
            if (op === 'archive') return 0
            return null
        })
        await dialog.getByRole('button', { name: '第一条' }).press('ArrowDown')
        await expect.poll(() => reads).toEqual([0, 1])
        await page.clock.setFixedTime(new Date('2026-12-02T10:00:00Z'))
        await page.evaluate(() => window.dispatchEvent(new Event('focus')))
        await expect.poll(() => total).toBe(3)
        release()
        await expect(dialog.locator('.metric-card')).toContainText('3')
        await expect(dialog.getByRole('button', { name: '第二条' })).toBeFocused()
        expect(reads).toEqual([0, 1, 1])
    },
)

test(
    'desktop archive keeps the confirmed version, refreshes a replaced snapshot and preserves the search',
    { tag: ['@todos.archive', '@todos.sync'] },
    async ({ page }) => {
        await page.clock.setFixedTime(new Date('2026-12-01T10:00:00Z'))
        const id = randomUUID()
        let revision = 3
        let nextDay = false
        const expected: (number | undefined)[] = []
        const { dialog } = await desktopArchive(page, ({ op, scope, expected: version, query }) => {
            const title = '校对 ' + revision
            const total = Number(revision < 6)
            if (op === 'select') return { id: 'guest', owner: null, lease: 'one', settings: {} }
            if (op === 'board') return { revision, projects: [] }
            if (op === 'stats') return { total, months: [], projects: [] }
            if (op === 'history') {
                const item = {
                    id,
                    title,
                    projectId: 'a',
                    projectTitle: '项目',
                    archivedAt: '2026-05-0' + revision + 'T12:00:00Z',
                }
                return {
                    revision,
                    page: 0,
                    pageSize: 25,
                    total,
                    items: total && title.includes(query!.search) ? [item] : [],
                }
            }
            if (op === 'detail')
                return { id, title, completed: true, dueDate: null, description: '详情版本 ' + revision }
            if (op === 'archive' && scope === 'automatic') {
                if (!nextDay) return 0
                nextDay = false
                revision++
                return 1
            }
            if (op === 'archive' || op === 'restore') {
                expected.push(version)
                if (op === 'restore') revision++
                throw 'conflict'
            }
            return null
        })
        await page.setViewportSize(minimumViewport)
        await dialog.getByRole('button', { name: '开始归档' }).click()
        nextDay = true
        await page.clock.setFixedTime(new Date('2026-12-02T10:00:00Z'))
        await page.evaluate(() => window.dispatchEvent(new Event('focus')))
        await expect(page.locator('.archive-item-title')).toHaveText('校对 4')
        await page.getByRole('button', { name: '确认归档' }).click()
        await expect(dialog.getByText('清单已更改，请重试。')).toBeVisible()
        const search = dialog.getByRole('searchbox', { name: '搜索归档待办' })
        await search.fill('校对')
        const row = dialog.getByRole('button', { name: '校对 4' })
        await expect(row).toBeEnabled()
        await row.press('Enter')
        await expect(dialog.getByText('详情版本 4')).toBeVisible()
        const restore = dialog.getByRole('button', { name: '恢复到清单' })
        await restore.press('Enter')
        await expect(dialog.getByText('详情版本 5')).toBeVisible()
        await expect(dialog.getByText('详情版本 4')).toHaveCount(0)
        await restore.press('Enter')
        await expect(search).toBeFocused()
        await expect(search).toHaveValue('校对')
        await expect(dialog.locator('.archive-item-title')).toHaveCount(0)
        expect(expected).toEqual([3, 4, 5])
    },
)

test(
    'offline desktop guest archives and restores without sending any requests to a service',
    { tag: ['@todos.archive', '@calendar'] },
    async ({ page }) => {
        const task = {
            id: randomUUID(),
            title: '离线档案',
            description: '访客记录',
            completed: true,
            completedOn: '2026-05-01',
            dueDate: null,
        }
        const project = { id: randomUUID(), title: '离线项目', archived: false }
        const item = {
            id: randomUUID(),
            projectId: project.id,
            projectTitle: project.title,
            title: task.title,
            archivedAt: '2026-05-02T12:00:00Z',
        }
        let archived = false
        const requests: string[] = []
        page.on('request', (r) => {
            if (r.url().includes('/api/v1/project-todos')) requests.push(r.url())
        })
        const { open, dialog } = await desktopArchive(page, (request) => {
            switch (request.op) {
                case 'select':
                    return { id: 'guest', owner: null, lease: 'one', settings: {} }
                case 'board':
                    return { revision: 3, projects: [{ ...project, tasks: archived ? [] : [task] }] }
                case 'stats':
                    return { total: Number(archived), months: [], projects: [] }
                case 'history':
                    return {
                        revision: archived ? 4 : 3,
                        page: 0,
                        pageSize: 25,
                        total: Number(archived),
                        items: archived ? [item] : [],
                    }
                case 'archive':
                    if (request.scope === 'automatic') return 0
                    archived = true
                    return 1
                case 'detail':
                    return task
                case 'restore':
                    archived = false
                    return {}
                default:
                    return null
            }
        })
        await dialog.getByRole('button', { name: '开始归档' }).click()
        await page.getByRole('button', { name: '确认归档' }).click()
        await dialog.getByRole('button', { name: '离线档案' }).click()
        await expect(dialog.getByText('访客记录')).toBeVisible()
        await page.reload()
        await page.getByRole('button', { name: '待办清单', exact: true }).click()
        await open.click()
        await dialog.getByRole('button', { name: '离线档案' }).click()
        await expect(dialog.getByText('访客记录')).toBeVisible()
        await dialog.getByRole('button', { name: '恢复到清单' }).click()
        await expect(dialog.getByText('待办已恢复到活动清单。')).toBeVisible()
        await expect(dialog.getByRole('table')).toHaveCount(0)
        expect(requests).toEqual([])
    },
)
