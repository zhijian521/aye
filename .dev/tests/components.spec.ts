import { expect, test } from '@playwright/test'
import { compactViewport, minimumViewport } from './fixtures/desktop-viewport'
import type { Page } from '@playwright/test'

import { openComponentGallery } from './fixtures/component-gallery'
import { rail, useDesktopShell } from './fixtures/workbench'

function componentPreview(page: Page, name: string) {
    return page.getByRole('region', { name: `${name} · 交互预览`, exact: true })
}

test(
    'page heading keeps the first panel in place with or without actions',
    { tag: '@components' },
    async ({ page }) => {
        await useDesktopShell(page)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        await openComponentGallery(page, 'Enter')
        await page.getByRole('searchbox', { name: '搜索组件' }).fill('PageHeading')
        await page
            .getByRole('navigation', { name: '组件分类' })
            .getByRole('button', { name: 'PageHeading', exact: true })
            .press('Enter')
        const preview = componentPreview(page, '页面标题 · PageHeading')
        const toggle = preview.getByRole('switch', { name: '显示右侧操作' })
        const action = preview.getByRole('button', { name: /显示说明|隐藏说明/ })
        const measure = () =>
            preview.locator('.page-example').evaluate((el) => {
                const heading = el.querySelector('.page-heading')!.getBoundingClientRect()
                const title = el.querySelector('h2')!.getBoundingClientRect()
                const panel = el.querySelector('.surface-panel')!.getBoundingClientRect()
                return { height: heading.height, title: title.top - heading.top, gap: panel.top - heading.bottom }
            })
        await expect(action).toBeVisible()
        await page.evaluate(() => document.fonts.ready)
        for (const size of [compactViewport, minimumViewport]) {
            await page.setViewportSize(size)
            const before = await measure()
            expect(before).toMatchObject({ height: 34, gap: size.height <= 700 ? 8 : 12 })
            await toggle.press('Space')
            await expect(toggle).toBeFocused()
            await expect(action).toHaveCount(0)
            expect(await measure()).toEqual(before)
            await toggle.press('Space')
            await action.press('Enter')
            await expect(action).toBeFocused()
            expect(await measure()).toEqual(before)
        }
    },
)

test(
    'the reusable modal traps focus, blocks implicit dismissal when locked and restores its opener',
    { tag: '@components' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        await openComponentGallery(page)
        await page.getByRole('searchbox', { name: '搜索组件' }).fill('Dialog')
        await page
            .getByRole('navigation', { name: '组件分类' })
            .getByRole('button', { name: 'Dialog', exact: true })
            .click()
        const trigger = page.getByRole('button', { name: '打开示例弹窗' })
        await trigger.click()
        const dialog = page.getByRole('dialog', { name: '编辑示例' })
        await expect(dialog).toBeVisible()
        const complete = dialog.getByRole('button', { name: '完成' })
        await complete.hover()
        await expect(dialog.getByRole('tooltip')).toBeVisible()
        await expect(complete).toHaveAccessibleDescription('关闭弹窗并返回组件预览，不保存任何数据。')
        await page.keyboard.press('Escape')
        await expect(dialog.getByRole('tooltip')).toHaveCount(0)
        await expect(dialog).toBeVisible()
        await dialog.getByRole('switch', { name: '阻止意外关闭' }).check()
        await page.keyboard.press('Escape')
        await expect(dialog).toBeVisible()
        await expect(dialog.getByRole('button', { name: '关闭弹窗' })).toBeDisabled()
        await page.mouse.click(8, 8)
        await expect(dialog).toBeVisible()
        await page.keyboard.press('Tab')
        expect(await page.evaluate(() => document.activeElement?.closest('dialog')?.open ?? false)).toBe(true)
        await dialog.getByRole('button', { name: '完成' }).click()
        await expect(dialog).toHaveCount(0)
        await expect(trigger).toBeFocused()
    },
)

test(
    'component directory groups the sidebar and jumps between continuously mounted examples',
    { tag: '@components' },
    async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await useDesktopShell(page)
        await page.goto('/')
        await openComponentGallery(page)

        const catalog = page.getByRole('navigation', { name: '组件分类' })
        const core = catalog.getByRole('list', { name: '基础组件', exact: true })
        const resources = catalog.getByRole('list', { name: '图表与资源', exact: true })
        const gallery = page.getByRole('region', { name: '组件库', exact: true })
        await expect(core.getByRole('button')).toHaveText(['布局导航', '按钮表单', '内容容器', '状态反馈'])
        await expect(resources.getByRole('button')).toHaveText(['数据可视化', '组合样板', '图标资源'])
        await expect(catalog.getByRole('button')).toHaveCount(7)
        await expect(gallery.getByRole('heading', { name: '布局导航', level: 1 })).toBeInViewport()

        const controls = core.getByRole('button', { name: '按钮表单', exact: true })
        const index = gallery.getByRole('navigation', { name: '快速定位组件' })
        const example = (name: string) => gallery.getByRole('article', { name: `${name} 示例`, exact: true })
        await controls.press('Enter')
        await expect(controls).toHaveAttribute('aria-current', 'page')
        await expect(controls).toBeFocused()
        await expect(index.getByRole('link')).toHaveCount(13)
        await expect(gallery.getByRole('article')).toHaveCount(13)
        await expect(index.getByRole('link', { name: '按钮', exact: true })).toHaveCSS('min-block-size', '28px')
        await expect(index.getByRole('link', { name: '操作行', exact: true })).toHaveCSS('transition-duration', '0s')
        const buttonPreview = componentPreview(page, '按钮 · Button')
        await buttonPreview.getByRole('button', { name: '刷新示例' }).click()

        const action = example('操作行 · ActionRow')
        const actionHeading = action.getByRole('heading', { name: '操作行 · ActionRow', exact: true })
        await expect(actionHeading).not.toBeInViewport()
        const jumpToAction = index.getByRole('link', { name: '操作行', exact: true })
        await jumpToAction.press('Enter')
        await expect(actionHeading).toBeInViewport({ ratio: 1 })
        await expect(action.locator('header:focus')).toContainText('ActionRow')
        await expect(buttonPreview.getByRole('status')).toHaveText('已刷新示例')
        const back = action.getByRole('link', { name: '回到索引' })
        await page.keyboard.press('Tab')
        await expect(back).toBeFocused()
        await back.press('Enter')
        await expect(index).toBeFocused()
        await expect(index).toBeInViewport({ ratio: 1 })
        await page.keyboard.press('Tab')
        await expect(index.getByRole('link').first()).toBeFocused()

        await page.setViewportSize(minimumViewport)
        await expect(index).toBeInViewport({ ratio: 1 })
        expect(await gallery.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(
            await gallery.evaluate((element) => element.clientWidth),
        )
        const ids = await gallery.locator('[id]').evaluateAll((elements) => elements.map((element) => element.id))
        expect(new Set(ids).size).toBe(ids.length)

        const search = page.getByRole('searchbox', { name: '搜索组件' })
        const brand = rail(page).getByRole('button', { name: 'Aye', exact: true })
        await brand.press('Enter')
        await search.fill('二维柱图')
        await expect(page.getByRole('status').filter({ hasText: '没有匹配的组件' })).toBeVisible()
        await search.fill('等距柱状图')
        const result = catalog.getByRole('button', { name: 'IsometricBarChart', exact: true })
        const isometric = example('等距柱状图 · IsometricBarChart')
        const isometricHeading = isometric.getByRole('heading', { name: '等距柱状图 · IsometricBarChart', exact: true })
        await result.press('Enter')
        await expect(isometricHeading).toBeInViewport({ ratio: 1 })
        await expect(isometric.locator('header:focus')).toContainText('IsometricBarChart')
        await expect(example('点阵分布图 · DotDistributionChart')).toBeVisible()
        await isometric.getByRole('link', { name: '回到索引' }).press('Enter')
        await brand.press('Enter')
        await result.press('Enter')
        await expect(isometric.locator('header:focus')).toContainText('IsometricBarChart')
        await page.setViewportSize(compactViewport)
        await search.clear()
        const charts = resources.getByRole('button', { name: '数据可视化', exact: true })
        await expect(charts).toHaveAttribute('aria-current', 'page')
        await charts.press('Enter')
        await expect(charts).toBeFocused()
        await expect(gallery.getByRole('heading', { name: '数据可视化', level: 1 })).toBeInViewport()
    },
)

test(
    'icon resources show the unified collection, one glyph per tile, with selectable names',
    { tag: '@components' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        await openComponentGallery(page, 'Enter')
        const catalog = page.getByRole('navigation', { name: '组件分类' })
        await catalog.getByRole('button', { name: '图标资源', exact: true }).press('Enter')
        const gallery = page.getByRole('region', { name: '组件库', exact: true })
        const icons = gallery.getByRole('list', { name: '双灰阶图标列表' })
        await expect(gallery.getByRole('heading', { name: '双灰阶图标 · ZhijianIcons' })).toBeVisible()
        await expect(gallery.getByRole('list', { name: '普通图标列表' })).toHaveCount(0)
        await expect(gallery.getByRole('navigation', { name: '快速定位组件' })).toHaveCount(0)
        for (const name of [
            'FilePlusIcon',
            'MoreHorizontalIcon',
            'AlarmClockIcon',
            'CalendarScheduleIcon',
            'CloudCheckIcon',
            'ChevronRightIcon',
            'GlobeIcon',
        ]) {
            await expect(icons.getByText(name, { exact: true })).toBeVisible()
        }
        const sidebarIcons = icons.getByRole('listitem').filter({ hasText: 'SidebarToggleIcon' })
        await expect(sidebarIcons).toHaveCount(2)
        await expect(sidebarIcons.filter({ hasText: '侧栏收起' }).locator('svg')).toHaveCSS('scale', '-1 1')
        expect(
            await icons
                .getByRole('listitem')
                .evaluateAll((tiles) => tiles.every((tile) => tile.querySelectorAll('svg').length === 1)),
        ).toBe(true)
        for (const name of ['SidebarToggle', '面板角标', '复选框勾线', '下拉选择箭头']) {
            await expect(icons.getByText(name, { exact: true })).toHaveCount(0)
        }
        const searchIconName = icons.getByText('SearchIcon', { exact: true })
        await searchIconName.dblclick()
        expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('SearchIcon')
        expect(await gallery.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(
            await gallery.evaluate((element) => element.clientWidth),
        )
    },
)

test(
    'control labels ignore text selection while editable values remain selectable',
    { tag: '@components' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        await openComponentGallery(page, 'Enter')
        const catalog = page.getByRole('navigation', { name: '组件分类' })
        const category = catalog.getByRole('button', { name: '按钮表单', exact: true })
        await category.dblclick()
        expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('')
        const preview = componentPreview(page, '按钮 · Button')
        const logButton = preview.getByRole('button', { name: '查看日志' })
        await logButton.dblclick()
        expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('')
        await expect(preview.getByRole('status')).toHaveText('已打开示例日志')
        const segments = componentPreview(page, '分段切换 · SegmentedControl')
        await expect(segments.getByRole('radio').first().locator('..')).toHaveCSS('user-select', 'none')
        const search = page.getByRole('searchbox', { name: '搜索组件' })
        await search.fill('Button')
        await search.press('Control+a')
        expect(await search.evaluate((input) => (input as HTMLInputElement).selectionEnd)).toBe(6)
        expect(await search.evaluate((input) => (input as HTMLInputElement).selectionStart)).toBe(0)
    },
)

test(
    'pagination gallery uses shared buttons and supports both sizes, keyboard and quiet motion',
    { tag: '@components' },
    async ({ page }) => {
        await page.setViewportSize({ width: 1200, height: 900 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        await openComponentGallery(page)
        await page.getByRole('link', { name: '分页', exact: true }).press('Enter')
        const preview = componentPreview(page, '分页 · Pagination')
        const known = preview.getByRole('navigation', { name: '演示完整分页' })
        const unknown = preview.getByRole('navigation', { name: '演示服务端分页' })
        const last = known.getByRole('button', { name: '第 5 页' })
        for (const [pagination, size, dimension] of [
            [known, 'md', '34px'],
            [unknown, 'sm', '28px'],
        ] as const) {
            const next = pagination.getByRole('button', { name: '下一页' })
            const current = pagination.getByRole('button', { name: '第 1 页' })
            await expect(next).toHaveClass(new RegExp(`\\bicon-button-${size}\\b`))
            await expect(current).toHaveClass(/\bzj-button\b/)
            await expect(current).toHaveClass(/\bis-primary\b/)
            for (const button of [next, current]) {
                await expect(button).toHaveCSS('width', dimension)
                await expect(button).toHaveCSS('height', dimension)
            }
        }
        await page.setViewportSize(minimumViewport)
        await expect(known.getByRole('button')).toHaveCount(7)
        const narrowBoxes = await known.getByRole('button').evaluateAll((buttons) =>
            buttons.map((button) => {
                const { top, width, height } = button.getBoundingClientRect()
                return [top, width, height]
            }),
        )
        expect(new Set(narrowBoxes.map(([top]) => top)).size).toBe(1)
        expect(narrowBoxes.every(([, width, height]) => width === height)).toBe(true)
        await expect(last).toHaveCSS('transition-duration', '0s')
        await last.press('Enter')
        await expect(last).toBeFocused()
        await expect(last).toHaveAttribute('aria-current', 'page')
        await expect(known.getByRole('button', { name: '下一页' })).toBeDisabled()
        await expect(known.getByRole('status')).toHaveText('第 5 页 / 共 5 页')
        await known.getByRole('button', { name: '上一页' }).press('Enter')
        await expect(known.getByRole('button', { name: '第 4 页' })).toHaveAttribute('aria-current', 'page')
        await known.getByRole('button', { name: '第 1 页' }).press('Enter')
        await expect(known.getByRole('button', { name: '上一页' })).toBeDisabled()
        await expect(unknown.getByRole('button', { name: '第 3 页' })).toHaveCount(0)
        await unknown.getByRole('button', { name: '下一页' }).press('Enter')
        await expect(unknown.getByRole('button', { name: '第 3 页' })).toBeEnabled()
        await expect(unknown.getByRole('status')).toHaveText('第 2 页')
        expect(await preview.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(
            await preview.evaluate((el) => el.clientWidth),
        )
    },
)

test(
    'component gallery groups searchable controls and verifies native selection, focus and quiet motion',
    { tag: '@components' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        await openComponentGallery(page)
        const search = page.getByRole('searchbox', { name: '搜索组件' })
        const nav = page.getByRole('navigation', { name: '组件分类' })
        await expect(nav).toHaveCSS('overflow-y', 'auto')
        await nav.evaluate((element) => {
            element.style.maxBlockSize = '166px'
        })
        expect(
            await nav.evaluate((element) => element.scrollHeight > element.clientHeight && element.clientHeight <= 166),
        ).toBe(true)
        await expect(page.getByRole('heading', { name: '布局导航', level: 1 })).toBeInViewport()
        await search.fill('分段切换')
        await expect(nav.getByRole('button')).toHaveCount(1)
        await nav.getByRole('button', { name: 'SegmentedControl' }).press('Enter')
        const preview = componentPreview(page, '分段切换 · SegmentedControl')
        const light = preview.getByRole('radiogroup', { name: '统计范围', exact: true })
        const today = light.getByRole('radio', { name: '今日' })
        const week = light.getByRole('radio', { name: '近 7 天' })
        const chart = preview.getByRole('radio', { name: '图表' })
        await expect(today).toBeChecked()
        await today.press('ArrowRight')
        await expect(week).toBeChecked()
        await expect(week).toBeFocused()
        await expect(week.locator('+ span')).toHaveCSS('outline-style', 'solid')
        await week.press('ArrowRight')
        await expect(today).toBeFocused()
        await expect(light.getByRole('radio', { name: '近 30 天' })).toBeDisabled()
        await today.press('Tab')
        await expect(chart).toBeFocused()
        await chart.press('ArrowRight')
        await expect(preview.getByRole('radio', { name: '列表' })).toBeChecked()
        await expect(preview.getByRole('status')).toHaveText('今日 · 列表')

        await search.fill('状态反馈')
        await nav.getByRole('button', { name: 'StatusBadge' }).click()
        await expect(
            componentPreview(page, '状态标签 · StatusBadge').getByRole('group', { name: '平面' }).getByText('待确认'),
        ).toBeVisible()
        await search.fill('Button')
        await nav.getByRole('button', { name: 'Button', exact: true }).click()
        const outline = componentPreview(page, '按钮 · Button').getByRole('button', { name: '查看日志' })
        await expect(outline).toHaveCSS('border-top-style', 'dashed')
        await expect(outline).toHaveCSS('transition-duration', '0s')

        await search.fill('SurfacePanel')
        await nav.getByRole('button', { name: 'SurfacePanel', exact: true }).press('Enter')
        const panels = componentPreview(page, '内容面板 · SurfacePanel').locator('.panel-examples > .surface-panel')
        await expect(panels).toHaveText(['浮起面板', '反光面板', '浅底面板', '今天要做'])
        const card = panels.filter({ hasText: '今天要做' })
        await expect(card).toHaveClass(/\bis-raised\b/)
        await expect(card.locator('button, input, time, svg')).toHaveCount(0)
    },
)

test(
    'component overview adapts its columns and keeps sample data and queue reachable by keyboard',
    { tag: '@components' },
    async ({ page }) => {
        await page.setViewportSize({ width: 1260, height: 900 })
        await page.goto('/')
        await openComponentGallery(page)
        await page.getByRole('searchbox', { name: '搜索组件' }).fill('总览样板')
        await page.getByRole('button', { name: 'OverviewPattern' }).click()
        const gallery = page.getByRole('region', { name: '组件库', exact: true })
        const preview = page.getByRole('region', { name: '总览样板预览' })
        const workflows = preview.getByRole('region', { name: '工作流', exact: true })
        const queue = preview.getByRole('region', { name: '待处理', exact: true })
        await expect(gallery.getByRole('heading', { name: '总览样板', exact: true })).toBeVisible()
        await expect(gallery.getByText('项目中使用')).toHaveCount(0)
        const wideQueue = await queue.boundingBox()
        const wideWorkflows = await workflows.boundingBox()
        expect(wideQueue?.y).toBe(wideWorkflows?.y)
        expect(wideQueue?.x).toBeGreaterThan(wideWorkflows?.x ?? 0)
        const activityTracks = await workflows
            .getByRole('img')
            .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().x))
        expect(activityTracks).toHaveLength(3)
        expect(new Set(activityTracks).size).toBe(1)

        await page.setViewportSize(minimumViewport)
        await preview.evaluate((node) => {
            node.style.maxInlineSize = '540px'
        })
        await expect.poll(async () => (await queue.boundingBox())?.x).toBe((await workflows.boundingBox())?.x)
        expect((await queue.boundingBox())?.y).toBeGreaterThan((await workflows.boundingBox())?.y ?? 0)
        expect(await preview.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
        expect(await preview.locator('.chart-plot').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
        await expect(preview.locator('.chart-category').filter({ hasText: /^\d{2}$/ })).toHaveText([
            '00',
            '03',
            '06',
            '09',
            '12',
            '15',
            '18',
            '21',
            '24',
        ])
        const annotation = preview.locator('.chart-annotation')
        await expect(annotation).toHaveText('09:30 有 1 次需要复查')
        await preview.getByText('查看图表数据', { exact: true }).press('Enter')
        const daily = await preview.getByRole('table').innerText()
        await preview.getByRole('radio', { name: '点阵图' }).press('ArrowRight')
        await expect(preview.getByRole('radio', { name: '等距柱图' })).toBeChecked()
        await expect(preview.getByRole('radio', { name: '今日' })).toBeChecked()
        await expect(annotation).toBeVisible()
        await preview.getByText('查看图表数据', { exact: true }).press('Enter')
        expect(await preview.getByRole('table').innerText()).toBe(daily)
        await preview.getByRole('radio', { name: '今日' }).press('ArrowRight')
        await expect(preview.getByRole('radio', { name: '近 7 天' })).toBeChecked()
        await expect(annotation).toHaveCount(0)
        await preview.getByRole('radio', { name: '等距柱图' }).press('ArrowLeft')
        await expect(preview.getByRole('radio', { name: '近 7 天' })).toBeChecked()
        await preview.getByText('查看图表数据', { exact: true }).press('Enter')
        await expect(preview.getByRole('table').getByRole('row')).toHaveCount(8)
        const first = queue.getByRole('button', { name: /确认同步冲突/ })
        const second = queue.getByRole('button', { name: /检查备份范围/ })
        await preview.getByRole('button', { name: '查看工作流' }).press('Enter')
        await expect(workflows.getByRole('list', { name: '工作流列表' })).toBeFocused()
        await expect(second.getByText('新增目录尚未纳入备份。')).toBeVisible()
        await expect(first).toHaveAttribute('aria-expanded', 'true')
        await second.press('Enter')
        await expect(first).toHaveAttribute('aria-expanded', 'false')
        await expect(second).toHaveAttribute('aria-expanded', 'true')
        await second.press('Tab')
        const inspect = queue.getByRole('button', { name: '查看详情' })
        await expect(inspect).toBeFocused()
        await inspect.press('Enter')
        const dialog = preview.getByRole('dialog', { name: '检查备份范围' })
        await expect(dialog).toContainText('RQ-013 · 示例详情')
        await page.keyboard.press('Escape')
        await expect(inspect).toBeFocused()
        await queue.getByRole('button', { name: '稍后处理', exact: true }).press('Enter')
        await expect(queue.getByRole('status')).toContainText('RQ-013 已标记为稍后处理')
        await first.press('Enter')
        await expect(queue.getByRole('button', { name: '稍后处理', exact: true })).toBeVisible()
        await expect(second.getByText('新增目录尚未纳入备份。')).toBeVisible()
        await second.press('Enter')
        await queue.getByRole('button', { name: '取消稍后处理' }).press('Enter')
        await expect(queue.getByRole('status')).toContainText('RQ-013 已取消稍后处理')
    },
)

test(
    'component gallery shows aligned actions, and notification state is not conveyed by color alone',
    { tag: '@components' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        await openComponentGallery(page)
        const search = page.getByRole('searchbox', { name: '搜索组件' })
        const nav = page.getByRole('navigation', { name: '组件分类' })
        const preview = componentPreview(page, '图标按钮 · IconButton')
        await search.fill('图标按钮')
        await nav.getByRole('button', { name: 'IconButton' }).press('Enter')
        const notification = preview.getByRole('button', { name: '通知，有未读消息' })
        const small = preview.getByRole('button', { name: '搜索（小号示例）' })
        await expect(notification).toHaveCSS('width', '34px')
        await expect(notification).toHaveCSS('height', '34px')
        await expect(small).toHaveCSS('width', '28px')
        await expect(small).toHaveCSS('height', '28px')
        await expect(preview.getByRole('button', { name: '设置（禁用）' })).toBeDisabled()
        await notification.press('Space')
        await expect(preview.getByRole('button', { name: '通知，无未读消息' })).toBeFocused()
        await expect(preview.getByRole('status')).toHaveText('没有未读通知')

        const sectionPreview = componentPreview(page, '区块标题 · SectionHeader')
        await search.fill('区块标题')
        await nav.getByRole('button', { name: 'SectionHeader' }).click()
        await expect(sectionPreview.getByRole('heading', { name: '同步记录', level: 3 })).toBeVisible()
        await sectionPreview.getByRole('button', { name: '刷新示例' }).press('Enter')
        await expect(sectionPreview.getByRole('status')).toHaveText('当前为第 2 版示例数据。')

        const noticePreview = componentPreview(page, '内联提示 · InlineNotice')
        await search.fill('内联提示')
        await nav.getByRole('button', { name: 'InlineNotice' }).click()
        await noticePreview.getByRole('button', { name: '确认示例' }).press('Enter')
        await expect(noticePreview.getByRole('alert')).toHaveCount(0)
        await expect(noticePreview.getByRole('status')).toHaveText('示例已确认。')
        await expect(noticePreview.getByRole('button', { name: '重置示例' })).toBeFocused()
    },
)

test(
    'message previews dismiss without shifting or stealing keyboard focus in a narrow window',
    { tag: ['@components', '@core.notification'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.clock.install()
        await page.goto('/')
        await openComponentGallery(page)
        await page.getByRole('searchbox', { name: '搜索组件' }).fill('消息提示')
        await page.getByRole('navigation', { name: '组件分类' }).getByRole('button', { name: 'MessageHost' }).click()
        const preview = componentPreview(page, '消息提示 · MessageHost')
        const success = preview.getByRole('button', { name: '显示成功提示' })
        const warning = preview.getByRole('button', { name: '显示警告提示' })
        await expect(success).toBeVisible()
        const before = await success.boundingBox()
        await success.press('Enter')
        const toast = preview.getByRole('button', { name: '关闭消息示例：已保存示例' })
        await expect(toast).toBeVisible()
        await expect(preview.locator('.message-host:not(.is-top-end)')).toHaveCSS('top', '28px')
        const successItem = preview.locator('.message-item[data-tone="success"]')
        await expect(successItem).toHaveCSS('background-color', 'rgb(168, 168, 168)')
        await expect(successItem.locator('.message-icon')).toHaveCSS('color', 'rgb(40, 81, 58)')
        const successBorder = await successItem.evaluate((element) => getComputedStyle(element).borderTopColor)
        await expect(success).toBeFocused()
        expect(await success.boundingBox()).toEqual(before)
        await toast.focus()
        await page.clock.fastForward(5000)
        await expect(toast).toBeFocused()
        await toast.press('Enter')
        await expect(toast).toHaveCount(0)
        await expect(success).toBeFocused()

        await success.press('Enter')
        const dismissedClose = preview.getByRole('button', { name: '关闭消息示例：已保存示例' })
        await dismissedClose.focus()
        await dismissedClose.press('Enter')
        await expect(dismissedClose).toHaveCount(0)
        await expect(success).toBeFocused()

        await success.press('Enter')
        const firstClose = preview.getByRole('button', { name: '关闭消息示例：已保存示例' })
        await firstClose.focus()
        const firstId = await firstClose.locator('xpath=ancestor::*[@data-message-id]').getAttribute('data-message-id')
        await warning.evaluate((button) => (button as HTMLButtonElement).click())
        await preview
            .getByRole('button', { name: '显示错误提示' })
            .evaluate((button) => (button as HTMLButtonElement).click())
        const secondClose = preview.getByRole('button', { name: '关闭消息示例：请核对后重试' })
        await success.evaluate((button) => ((button as HTMLButtonElement).disabled = true))
        await preview
            .getByRole('button', { name: '显示撤销提示' })
            .evaluate((button) => (button as HTMLButtonElement).click())
        await expect(preview.locator('[data-message-id=' + JSON.stringify(firstId) + ']')).toHaveAttribute('inert', '')
        await expect(secondClose).toBeFocused()
        const activeCloseButtons = preview.locator('.message-item:not([inert]) .message-close')
        while (await activeCloseButtons.count()) {
            await activeCloseButtons.first().click()
        }

        await page.mouse.move(1, 1)
        await warning.press('Enter')
        const warningToast = preview.getByRole('button', { name: '关闭消息示例：请核对后重试' })
        await expect(warningToast).toBeVisible()
        const warningItem = preview.locator('.message-item[data-tone="warning"]')
        await expect(warningItem).toHaveCSS('background-color', 'rgb(168, 168, 168)')
        await expect(warningItem.locator('.message-icon')).toHaveCSS('color', 'rgb(101, 69, 25)')
        await expect(warningItem).toHaveCSS('border-top-color', successBorder)
        await page.clock.fastForward(4500)
        await expect(warningToast).toHaveCount(0)

        await preview.getByRole('button', { name: '显示错误提示' }).press('Enter')
        const errorItem = preview.locator('.message-item[data-tone="error"]')
        await expect(errorItem).toHaveCSS('background-color', 'rgb(168, 168, 168)')
        await expect(errorItem.locator('.message-icon')).toHaveCSS('color', 'rgb(114, 46, 57)')
        await errorItem.getByRole('button', { name: '关闭消息示例：保存示例失败' }).press('Enter')

        const triggerUndo = preview.getByRole('button', { name: '显示撤销提示' })
        await triggerUndo.press('Enter')
        const undo = preview.getByRole('button', { name: '撤销', exact: true })
        await expect(undo).toBeVisible()
        await expect(triggerUndo).toBeFocused()
        await undo.press('Enter')
        await expect(undo).toHaveCount(0)
        await expect(preview.getByRole('button', { name: '关闭消息示例：已恢复示例' })).toBeVisible()

        const showAlarm = preview.getByRole('button', { name: '试播闹钟提醒' })
        await showAlarm.focus()
        const triggerBounds = await showAlarm.boundingBox()
        await showAlarm.press('Enter')
        const closeAlarm = page.getByRole('button', { name: '关闭消息示例：闹钟：每日任务' })
        await expect(closeAlarm).toBeInViewport()
        const alarmBounds = (await page.locator('.workspace-alarm-stack .message-item').boundingBox())!
        const panel = (await page.locator('.workspace > .shell-window > .shell-main').boundingBox())!
        expect(panel.x + panel.width - (alarmBounds.x + alarmBounds.width)).toBeCloseTo(14, 0)
        expect(alarmBounds.y - Math.max(0, panel.y)).toBeCloseTo(14, 0)
        expect(alarmBounds.height).toBeCloseTo(50, 0)
        expect(await showAlarm.boundingBox()).toEqual(triggerBounds)
        await expect(showAlarm).toBeFocused()
        await closeAlarm.hover()
        await page.clock.fastForward(31_000)
        await expect(closeAlarm).toBeVisible()
        await page.mouse.move(1, 1)
        await page.clock.fastForward(31_000)
        await expect(closeAlarm).toHaveCount(0)
        await expect(showAlarm).toBeFocused()
    },
)

test(
    'alarm preview animates without shifting its content-panel insets in the desktop shell',
    { tag: ['@components', '@fantasy.alarm', '@core.notification'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await useDesktopShell(page)
        await page.goto('/')
        await openComponentGallery(page)
        await page.getByRole('searchbox', { name: '搜索组件' }).fill('消息提示')
        await page.getByRole('navigation', { name: '组件分类' }).getByRole('button', { name: 'MessageHost' }).click()
        const stack = page.locator('.workspace-alarm-stack')
        const transitions = await stack.evaluateHandle((element) => {
            const properties = new Set<string>()
            element.addEventListener('transitionrun', (event) => {
                if (!(event instanceof TransitionEvent) || !(event.target instanceof HTMLElement)) return
                const phase = event.target.classList.contains('message-enter-active')
                    ? 'enter'
                    : event.target.classList.contains('message-leave-active')
                      ? 'leave'
                      : undefined
                if (phase) properties.add(`${phase}:${event.propertyName}`)
            })
            return properties
        })
        await componentPreview(page, '消息提示 · MessageHost').getByRole('button', { name: '试播闹钟提醒' }).click()

        const panel = page.locator('.workspace > .shell-window > .shell-main')
        const card = stack.locator('.message-item')
        await expect
            .poll(() => transitions.evaluate((properties) => [...properties].sort()))
            .toEqual(['enter:opacity', 'enter:transform'])
        await expect(card).not.toHaveClass(/message-enter-active/)
        for (const width of [1440, minimumViewport.width]) {
            await page.setViewportSize({ width, height: minimumViewport.height })
            await expect(card).toBeInViewport()
            const panelBounds = (await panel.boundingBox())!
            const cardBounds = (await card.boundingBox())!
            expect(cardBounds.y - panelBounds.y).toBeCloseTo(14, 0)
            expect(panelBounds.x + panelBounds.width - (cardBounds.x + cardBounds.width)).toBeCloseTo(14, 0)
        }
        await card.getByRole('button', { name: '关闭消息示例：闹钟：每日任务' }).click()
        await expect(card).toHaveCount(0)
        expect(await transitions.evaluate((properties) => [...properties].sort())).toEqual([
            'enter:opacity',
            'enter:transform',
            'leave:opacity',
            'leave:transform',
        ])
    },
)

test(
    'library charts expose exact counts and compare the same timeline by keyboard',
    { tag: '@components' },
    async ({ page }) => {
        await page.goto('/')
        await openComponentGallery(page)
        const search = page.getByRole('searchbox', { name: '搜索组件' })
        const nav = page.getByRole('navigation', { name: '组件分类' })
        await search.fill('点阵分布图')
        await nav.getByRole('button', { name: 'DotDistributionChart' }).click()
        const dotsPreview = componentPreview(page, '点阵分布图 · DotDistributionChart')
        await dotsPreview.getByText('查看图表数据', { exact: true }).press('Enter')
        const dots = dotsPreview.getByRole('table', { name: '时段运行分布' })
        await expect(dotsPreview.locator('.current-marker')).toHaveText('当前 11:02')
        await expect(dotsPreview.locator('.chart-category').filter({ hasText: /^\d{2}$/ })).toHaveText([
            '00',
            '03',
            '06',
            '09',
            '12',
            '15',
            '18',
            '21',
            '24',
        ])
        await expect(dots.getByRole('row', { name: /04:00 缺失 0/ })).toBeVisible()
        await expect(dots.getByRole('row', { name: /11:00 8 4 当前时段/ })).toBeVisible()
        await expect(dots.getByText('有 1 次需要复查')).toBeVisible()
        await dotsPreview.getByRole('radio', { name: '大计数' }).press('Space')
        await expect(dots.getByRole('row', { name: /10:00 126 0/ })).toBeVisible()
        expect(await dotsPreview.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)

        await search.fill('等距柱图实验')
        await nav.getByRole('button', { name: 'IsometricBarPattern' }).click()
        const experiment = page.getByRole('region', { name: '等距柱图实验预览' })
        const isometric = experiment.getByRole('figure', { name: '24 小时运行分布' })
        await expect(isometric.locator('svg')).toBeVisible()
        await expect(experiment.locator('.now-marker')).toHaveText('当前 11:02')
        await expect(isometric.locator('.axis-tick text')).toHaveText([
            '00',
            '03',
            '06',
            '09',
            '12',
            '15',
            '18',
            '21',
            '24',
        ])
        expect(await isometric.locator('.front').count()).toBeGreaterThan(6)
        expect(await isometric.locator('.planned').count()).toBeGreaterThan(0)
        await expect(experiment.getByRole('heading', { name: '点阵对照' })).toBeVisible()
        const comparison = experiment.getByRole('figure', { name: '24 小时运行点阵' })
        await expect(comparison.locator('.chart-column')).toHaveCount(49)
        await expect(comparison.locator('.chart-category').filter({ hasText: /^\d{2}$/ })).toHaveText([
            '00',
            '03',
            '06',
            '09',
            '12',
            '15',
            '18',
            '21',
            '24',
        ])
        expect(await comparison.locator('.chart-plot').evaluate((el) => el.scrollWidth)).toBe(
            await comparison.locator('.chart-plot').evaluate((el) => el.clientWidth),
        )
        await comparison.getByText('查看图表数据', { exact: true }).press('Enter')
        await expect(comparison.getByRole('row', { name: /^11:30 0 9/ })).toBeVisible()
        await isometric.getByText('查看图表数据', { exact: true }).press('Enter')
        expect(await isometric.getByRole('row').allTextContents()).toEqual(
            await comparison.getByRole('row').allTextContents(),
        )
        await expect(page.getByText('项目中使用')).toHaveCount(0)
    },
)

test(
    'chart gallery shows point tooltips and a standalone isometric example',
    { tag: '@components' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await useDesktopShell(page)
        await page.goto('/')
        await openComponentGallery(page)
        const search = page.getByRole('searchbox', { name: '搜索组件' })
        const preview = componentPreview(page, '点阵分布图 · DotDistributionChart')
        await search.fill('点阵分布图')
        await page.getByRole('button', { name: 'DotDistributionChart' }).click()
        const columns = preview.locator('.dot-series .chart-column')
        const tooltip = page.locator('.zj-tooltip:popover-open')

        await columns.nth(19).hover()
        await expect(tooltip).toHaveText('09:30 已运行：12 计划：0 事件：有 1 次需要复查')
        await expect(tooltip).toHaveAttribute('aria-hidden', 'true')
        await expect(tooltip).toHaveCSS('transition-duration', '0s')
        await expect(columns.nth(19)).not.toHaveAttribute('title')
        await columns.nth(22).hover()
        await expect(tooltip).toHaveText('11:00 已运行：8 计划：4 当前 11:02')
        await page.keyboard.press('Escape')
        await expect(tooltip).toHaveCount(0)
        await columns.nth(8).hover()
        await expect(tooltip).toHaveText('04:00 已运行：缺失 计划：0')
        await preview.getByRole('radio', { name: '大计数' }).press('Space')
        await columns.nth(20).hover()
        await expect(tooltip).toHaveText('10:00 已运行：126 计划：0')
        await columns.last().hover()
        await expect(tooltip).toHaveText('24:00 已运行：0 计划：0')
        const bounds = (await tooltip.boundingBox())!
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(page.viewportSize()!.width - 8)
        await page.getByRole('heading', { name: '点阵分布图 · DotDistributionChart' }).hover()
        await expect(tooltip).toHaveCount(0)

        await search.fill('等距柱状图')
        await page.getByRole('button', { name: 'IsometricBarChart', exact: true }).click()
        const isometricPreview = componentPreview(page, '等距柱状图 · IsometricBarChart')
        const figure = isometricPreview.getByRole('figure', { name: '时段运行分布' })
        await expect(figure.locator('.iso-column')).toHaveCount(49)
        await expect(figure.locator('.chart-legend-item')).toHaveText(['已运行', '计划', '当前时段', '事件', '×缺失'])
        await expect(figure.locator('.axis-tick text')).toHaveText([
            '00',
            '03',
            '06',
            '09',
            '12',
            '15',
            '18',
            '21',
            '24',
        ])
        await expect(figure.locator('.now-marker')).toHaveText('当前 11:02')
        await isometricPreview.getByRole('radio', { name: '常规数据' }).press('Tab')
        const summary = figure.getByText('查看图表数据')
        await expect(summary).toBeFocused()
        await summary.press('Enter')
        await expect(figure.getByRole('row', { name: /11:00 8 4 当前时段/ })).toBeVisible()
        await isometricPreview.getByRole('radio', { name: '无数据' }).press('Space')
        await expect(figure.getByText('暂无图表数据')).toBeVisible()
    },
)

test(
    'the dot chart stacks vertically at desktop sizes and only adds a tab stop when it overflows',
    { tag: '@components' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await useDesktopShell(page)
        await page.goto('/')
        await openComponentGallery(page)
        const search = page.getByRole('searchbox', { name: '搜索组件' })
        await search.fill('点阵分布图')
        await page.getByRole('button', { name: 'DotDistributionChart' }).click()
        const preview = componentPreview(page, '点阵分布图 · DotDistributionChart')
        const plot = preview.locator('.chart-plot')
        const region = preview.getByRole('region', { name: '时段运行分布' })
        const summary = preview.getByText('查看图表数据', { exact: true })
        for (const width of [minimumViewport.width, 1280]) {
            await page.setViewportSize({ width, height: minimumViewport.height })
            await expect(plot).toHaveAttribute('tabindex', '-1')
            const result = await plot.evaluate((el) => {
                const clip = el.getBoundingClientRect()
                const stack = el.querySelectorAll('.dot-stack')[20]
                const dots = Array.from(stack.querySelectorAll('.mark'), (dot) => dot.getBoundingClientRect())
                const labels = Array.from(el.querySelectorAll('.chart-category, .current-marker span')).filter(
                    (label) => label.textContent?.trim(),
                )
                return {
                    overflow: el.scrollWidth - el.clientWidth,
                    count: dots.length,
                    vertical: dots.every(
                        (dot, index) => dot.x === dots[0].x && (index === 0 || dot.bottom < dots[index - 1].top),
                    ),
                    labelsVisible: labels.every((label) => {
                        const range = document.createRange()
                        range.selectNodeContents(label)
                        const text = range.getBoundingClientRect()
                        const unclipped =
                            getComputedStyle(label).overflowX === 'visible' || label.scrollWidth <= label.clientWidth
                        return unclipped && text.left >= clip.left && text.right <= clip.right
                    }),
                }
            })
            expect(result).toEqual({ overflow: 0, count: 14, vertical: true, labelsVisible: true })
        }
        await preview
            .getByRole('figure', { name: '时段运行分布' })
            .evaluate((el) => el.style.setProperty('--zj-dot-column-size', '14px'))
        await page.setViewportSize(minimumViewport)
        await preview.getByRole('figure').evaluate((node) => {
            node.style.maxInlineSize = '300px'
        })
        await expect.poll(() => plot.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(0)
        expect(
            await plot.evaluate((el) => ({
                height: getComputedStyle(el, '::-webkit-scrollbar').height,
                buttons: getComputedStyle(el, '::-webkit-scrollbar-button').display,
                style: getComputedStyle(el).scrollbarWidth,
            })),
        ).toEqual({ height: '6px', buttons: 'none', style: 'auto' })
        await expect(plot).toHaveAttribute('tabindex', '0')
        await preview.getByRole('radio', { name: '常规数据' }).press('Tab')
        await expect(region).toBeFocused()
        await page.keyboard.press('ArrowRight')
        await expect.poll(() => plot.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0)
        await page.keyboard.press('Tab')
        await expect(summary).toBeFocused()
        await page.keyboard.press('Enter')
        await expect(preview.getByRole('table', { name: '时段运行分布' })).toBeVisible()

        await preview.getByRole('figure').evaluate((node) => {
            node.style.removeProperty('max-inline-size')
        })
        await page.setViewportSize({ width: 1280, height: 900 })
        await expect(plot).toHaveAttribute('tabindex', '-1')
        await expect(region).toHaveCount(0)
        await preview.getByRole('radio', { name: '常规数据' }).press('Tab')
        await expect(summary).toBeFocused()
    },
)

test(
    'regular and compact buttons optically center labels without shifting icons',
    { tag: '@components' },
    async ({ page }) => {
        await page.goto('/')
        await openComponentGallery(page)
        await page.getByRole('searchbox', { name: '搜索组件' }).fill('Button')
        await page
            .getByRole('navigation', { name: '组件分类' })
            .getByRole('button', { name: 'Button', exact: true })
            .click()
        const preview = componentPreview(page, '按钮 · Button')
        const save = preview.getByRole('button', { name: '保存示例' })
        const confirm = preview.getByRole('button', { name: '确认', exact: true })
        await expect(save).toHaveCSS('height', '34px')
        await expect(confirm).toHaveCSS('height', '28px')
        await expect(save).toHaveCSS('padding-block-start', '6px')
        await expect(save).toHaveCSS('padding-block-end', '4px')
        for (const button of [
            save,
            confirm,
            preview.getByRole('button', { name: '查看日志' }),
            preview.getByRole('button', { name: '刷新示例' }),
        ]) {
            expect(
                await button.evaluate((element) => {
                    const buttonBox = element.getBoundingClientRect()
                    const iconBox = element.querySelector('svg')!.getBoundingClientRect()
                    return iconBox.y + iconBox.height / 2 - buttonBox.y - buttonBox.height / 2
                }),
            ).toBeCloseTo(0, 0)
        }
        await preview.getByRole('button', { name: '刷新示例' }).press('Enter')
        await expect(preview.getByRole('status')).toHaveText('已刷新示例')
    },
)

test(
    'compact tabs inside the segmented-control example keep the selected tab visible on overflow',
    { tag: '@components' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        await openComponentGallery(page)
        await page.getByRole('searchbox', { name: '搜索组件' }).fill('分段切换')
        await page.getByRole('button', { name: 'SegmentedControl', exact: true }).click()
        const preview = componentPreview(page, '分段切换 · SegmentedControl')
        const compact = preview.getByRole('tablist', { name: '紧凑标签页', exact: true })
        await expect(compact).toHaveCSS('flex-wrap', 'nowrap')
        await compact.evaluate((track: HTMLElement) => track.style.setProperty('--zj-tabs-track-width', '100px'))
        expect(await compact.evaluate((track) => track.scrollWidth)).toBeGreaterThan(100)

        const first = compact.getByRole('tab').first()
        const last = compact.getByRole('tab').last()
        await first.press('End')
        await expect(last).toBeFocused()
        await expect(last).toHaveAttribute('aria-selected', 'true')
        await expect.poll(() => compact.evaluate((track) => track.scrollLeft)).toBeGreaterThan(0)
        await expect(compact.locator('.tab-slider')).toHaveCSS('transition-duration', '0s')
        const lastLabel = (await last.innerText()).trim()
        await page.keyboard.press('Tab')
        await expect(preview.getByRole('tabpanel', { name: lastLabel, exact: true })).toBeFocused()
        await last.press('Home')
        await expect(first).toBeFocused()
        await expect(first).toHaveAttribute('aria-selected', 'true')
        await expect.poll(() => compact.evaluate((track) => track.scrollLeft)).toBeLessThanOrEqual(3)
    },
)

test(
    'one slider follows selected items on both axes and respects reduced motion',
    { tag: '@components' },
    async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await page.goto('/')
        const primary = rail(page)
        const railSlider = primary.locator('.rail-slider')
        const assistant = primary.getByRole('button', { name: '梦幻助手', exact: true })
        await expect(railSlider).toBeVisible()
        await railSlider.evaluate((element) => (element.dataset.testMarker = 'same-slider'))
        const railStart = await railSlider.boundingBox()
        await assistant.press('Enter')
        await expect(assistant).toHaveAttribute('aria-current', 'location')
        await expect(railSlider).toHaveAttribute('data-test-marker', 'same-slider')
        await expect(railSlider).toHaveCSS('transition-duration', '0.24s')
        await expect
            .poll(async () => Math.abs((await railSlider.boundingBox())!.y - (await assistant.boundingBox())!.y))
            .toBeLessThan(0.5)
        expect((await railSlider.boundingBox())!.y).toBeGreaterThan(railStart!.y)

        await openComponentGallery(page)
        const search = page.getByRole('searchbox', { name: '搜索组件' })
        await search.fill('分段切换')
        await page.getByRole('button', { name: 'SegmentedControl', exact: true }).click()
        const group = page.getByRole('radiogroup', { name: '统计范围', exact: true })
        const slider = group.locator('.segment-slider')
        const today = group.getByRole('radio', { name: '今日' })
        const week = group.getByRole('radio', { name: '近 7 天' })
        const dark = page.getByRole('radiogroup', { name: '深色统计范围' })
        await expect(slider).toHaveCSS('background-color', 'rgba(217, 221, 218, 0.42)')
        await expect(dark.locator('.segment-slider')).toHaveCSS('background-color', 'rgb(66, 71, 70)')
        await expect(dark.getByRole('radio', { name: '今日' })).toBeChecked()
        await slider.evaluate((element) => {
            element.dataset.testMarker = 'same-slider'
            element.addEventListener('transitionrun', (event) => {
                if ((event as TransitionEvent).propertyName === 'transform') element.dataset.testMoved = 'true'
            })
        })
        const start = await slider.boundingBox()
        await today.press('ArrowRight')
        await expect(week).toBeChecked()
        await expect(slider).toHaveAttribute('data-test-marker', 'same-slider')
        await expect(slider).toHaveAttribute('data-test-moved', 'true')
        await expect
            .poll(async () =>
                Math.abs((await slider.boundingBox())!.x - (await week.locator('+ span').boundingBox())!.x),
            )
            .toBeLessThan(0.5)
        const destination = await slider.boundingBox()
        expect(destination!.x).toBeGreaterThan(start!.x)
        expect(destination!.width).toBeGreaterThan(start!.width)

        await page.setViewportSize(minimumViewport)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await expect(slider).toHaveCSS('transition-duration', '0s')
        await week.press('ArrowLeft')
        await expect(today).toBeFocused()
        await expect
            .poll(async () =>
                Math.abs((await slider.boundingBox())!.x - (await today.locator('+ span').boundingBox())!.x),
            )
            .toBeLessThan(0.5)
        await expect(railSlider).toBeHidden()
        await assistant.press('Enter')
        await expect(railSlider).toHaveCSS('transition-duration', '0s')
    },
)

test(
    'secondary navigation highlight stays aligned without animating when the desktop viewport returns',
    { tag: ['@components', '@shell'] },
    async ({ page }) => {
        await useDesktopShell(page)
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await page.goto('/')
        await openComponentGallery(page, 'Enter')
        const catalog = page.getByRole('navigation', { name: '组件分类' })
        const slider = catalog.locator('.sidebar-slider')
        const selected = catalog.getByRole('button', { name: '布局导航', exact: true })
        await expect(selected).toHaveAttribute('aria-current', 'page')
        const transitions = await slider.evaluateHandle((element) => {
            const properties: string[] = []
            element.addEventListener('transitionrun', (event) =>
                properties.push((event as TransitionEvent).propertyName),
            )
            return properties
        })
        const originalWidth = (await selected.boundingBox())!.width

        for (const viewport of [compactViewport, { width: 1440, height: 900 }]) {
            await page.setViewportSize(viewport)
            await expect(selected).toHaveAttribute('aria-current', 'page')
            await expect
                .poll(async () => {
                    const item = (await selected.boundingBox())!
                    return viewport === compactViewport
                        ? item.width < originalWidth
                        : Math.abs(item.width - originalWidth) < 0.5
                })
                .toBe(true)
            await expect
                .poll(async () => {
                    const item = (await selected.boundingBox())!
                    const highlight = (await slider.boundingBox())!
                    return Math.max(Math.abs(item.y - highlight.y), Math.abs(item.width - highlight.width))
                })
                .toBeLessThan(0.5)
            expect(await transitions.jsonValue()).toEqual([])
        }
    },
)

test(
    'secondary navigation glides across groups and stays aligned in the scrolled catalog',
    { tag: ['@components', '@shell'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await page.goto('/')
        await openComponentGallery(page, 'Enter')
        const catalog = page.getByRole('navigation', { name: '组件分类' })
        const slider = catalog.locator('.sidebar-slider')
        const initial = catalog.getByRole('button', { name: '布局导航', exact: true })
        const next = catalog.getByRole('button', { name: '状态反馈', exact: true })
        const final = catalog.getByRole('button', { name: '图标资源', exact: true })
        await expect(initial).toHaveAttribute('aria-current', 'page')
        await expect(slider).toHaveCSS('transition-duration', '0.24s')
        await slider.evaluate((element) => {
            element.dataset.testMarker = 'same-slider'
            element.addEventListener('transitionrun', (event) => {
                if ((event as TransitionEvent).propertyName === 'transform') element.dataset.testMoved = 'true'
            })
        })
        await catalog.evaluate((element) => {
            element.style.maxBlockSize = '166px'
        })
        await next.focus()
        expect(await catalog.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
        await next.press('Enter')
        await expect(next).toHaveAttribute('aria-current', 'page')
        await final.focus()
        await final.press('Enter')
        await expect(final).toHaveAttribute('aria-current', 'page')
        await expect(slider).toHaveAttribute('data-test-marker', 'same-slider')
        await expect(slider).toHaveAttribute('data-test-moved', 'true')
        await expect
            .poll(async () => {
                const selected = (await final.boundingBox())!
                const highlight = (await slider.boundingBox())!
                return Math.max(
                    Math.abs(selected.x - highlight.x),
                    Math.abs(selected.y - highlight.y),
                    Math.abs(selected.width - highlight.width),
                )
            })
            .toBeLessThan(0.5)

        await page.emulateMedia({ reducedMotion: 'reduce' })
        await next.press('Enter')
        await expect(slider).toHaveCSS('transition-duration', '0s')
        await expect
            .poll(async () => Math.abs((await next.boundingBox())!.y - (await slider.boundingBox())!.y))
            .toBeLessThan(0.5)
    },
)

test(
    'checkbox gallery previews the small indicator with native keyboard and label activation',
    { tag: '@components' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        await openComponentGallery(page)
        await page.getByRole('searchbox', { name: '搜索组件' }).fill('Checkbox')
        await page
            .getByRole('navigation', { name: '组件分类' })
            .getByRole('button', { name: 'Checkbox', exact: true })
            .press('Enter')
        const preview = componentPreview(page, '复选框 · Checkbox')
        const regular = preview.getByRole('checkbox', { name: '包含已归档项目' })
        const small = preview.getByRole('checkbox', { name: '小号 · 包含已完成待办' })
        const smallIndicator = small.locator('+ .check-box')
        await expect(regular.locator('+ .check-box')).toHaveCSS('width', '17px')
        await expect(smallIndicator).toHaveCSS('width', '12px')
        await expect(preview.getByText('小号 · 包含已完成待办', { exact: true })).toHaveCSS('font-size', '12px')
        await expect(smallIndicator).toHaveCSS('transition-duration', '0s')
        await regular.focus()
        await page.keyboard.press('Tab')
        await expect(small).toBeFocused()
        await expect(smallIndicator).toHaveCSS('outline-style', 'solid')
        await page.keyboard.press('Space')
        await expect(small).toBeChecked()
        await preview.getByText('小号 · 包含已完成待办', { exact: true }).click()
        await expect(small).not.toBeChecked()
        await expect(regular).not.toBeChecked()
    },
)

test(
    'new library components keep native editing, file clearing and safe keyboard confirmation in a narrow window',
    { tag: '@components' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        await openComponentGallery(page)
        const search = page.getByRole('searchbox', { name: '搜索组件' })
        const nav = page.getByRole('navigation', { name: '组件分类' })
        async function show(id: string, label: string) {
            await search.fill(id)
            await nav.getByRole('button', { name: id, exact: true }).press('Enter')
            return componentPreview(page, `${label} · ${id}`)
        }
        const dates = await show('DateTimeField', '日期时间')
        await dates.getByLabel('月份', { exact: true }).fill('2025-01')
        await expect(dates.getByLabel('月份', { exact: true })).toHaveValue('2025-01')
        const day = dates.getByLabel('日期', { exact: true })
        await expect(day).toHaveCSS('min-block-size', '48px')
        await expect(day).toHaveCSS('text-align', 'center')
        await expect(dates.getByLabel('时间', { exact: true })).toHaveCSS('min-block-size', '48px')
        await day.press('Alt+ArrowDown')
        const calendar = dates.getByRole('dialog', { name: '选择日期', exact: true })
        const dateGrid = calendar.getByRole('grid', { name: /2026/ })
        await expect(dateGrid.getByRole('columnheader', { name: '星期一' })).toBeVisible()
        await expect(dateGrid.getByRole('row')).toHaveCount(6)
        await expect(dateGrid.getByRole('gridcell', { name: /2026年12月5日.*星期六/ })).toBeVisible()
        await expect(calendar.locator('[data-value="2026-12-05"]')).toBeFocused()
        // 单位数和两位数日期都要占满各自的格子，选中背景和点击范围不能随数字宽度变化。
        const dateButtons = dateGrid.getByRole('button')
        expect(
            await dateButtons.evaluateAll((buttons) =>
                buttons.every((button) => button.clientWidth === button.parentElement!.clientWidth),
            ),
        ).toBe(true)
        await page.keyboard.press('ArrowRight')
        await page.keyboard.press('Enter')
        await expect(day).toHaveValue('2026-12-07')
        await dates.getByRole('button', { name: '选择日期' }).press('Enter')
        await expect(calendar.locator('[data-value="2026-12-07"]')).toBeFocused()
        await expect(calendar.getByRole('button', { name: '上个月' })).toBeDisabled()
        await page.keyboard.press('ArrowLeft')
        await expect(calendar.locator('[data-value="2026-12-05"]')).toBeFocused()
        await calendar.getByRole('button', { name: '下个月' }).click()
        await expect(calendar.getByRole('button', { name: '下个月' })).toBeDisabled()
        await expect(calendar.locator('[data-value="2027-01-02"]')).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(day).toHaveValue('2026-12-07')
        await expect(dates.getByRole('button', { name: '选择日期' })).toBeFocused()
        await dates.getByRole('button', { name: '选择月份' }).click()
        const months = dates.getByRole('dialog', { name: '选择月份' })
        await months.getByRole('button', { name: '下一年' }).click()
        await months.getByRole('button', { name: '2026-02' }).click()
        await expect(dates.getByLabel('月份', { exact: true })).toHaveValue('2026-02')
        await dates.getByRole('button', { name: '选择时间' }).click()
        const clock = dates.getByRole('dialog', { name: '选择时间' })
        await clock.getByRole('combobox', { name: '时', exact: true }).selectOption('18')
        await clock.getByRole('combobox', { name: '分', exact: true }).selectOption('45')
        await clock.getByRole('button', { name: '确定' }).press('Enter')
        await expect(dates.getByLabel('时间', { exact: true })).toHaveValue('18:45')
        const textFields = await show('TextField', '文本输入')
        const unitPrice = textFields.getByRole('textbox', { name: '单价（元）' })
        await unitPrice.fill('123.45')
        await expect(unitPrice).toHaveValue('123.45')
        await expect(unitPrice).toHaveCSS('text-align', 'center')
        await expect(unitPrice).toHaveCSS('min-block-size', '48px')
        expect(
            await unitPrice.evaluate((input) => {
                const field = input.getBoundingClientRect()
                const row = input.closest('.price-example')!.getBoundingClientRect()
                return field.width < row.width && Math.abs(field.x + field.width / 2 - row.x - row.width / 2) < 1
            }),
        ).toBe(true)
        const note = await show('TextareaField', '多行文本')
        await note.getByLabel('示例备注').fill('两行\n文本')
        await expect(note.getByText('5 / 120 字')).toBeVisible()
        const files = await show('FileField', '文件选择')
        const input = files.getByLabel('示例文件', { exact: true })
        const choose = files.getByText('选取示例', { exact: true })
        const name = `${'long-file-name-'.repeat(16)}sample.txt`
        const attachment = { name, mimeType: 'text/plain', buffer: Buffer.from('sample') }
        await expect(files.getByText('未选取示例文件')).toBeVisible()
        const [chooser] = await Promise.all([page.waitForEvent('filechooser'), input.press('Enter')])
        await chooser.setFiles(attachment)
        const filename = files.getByTitle(name)
        await expect(filename).toHaveText(name)
        await expect(filename).toHaveCSS('text-overflow', 'ellipsis')
        expect(await filename.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
        expect(
            await filename.evaluate((el) => {
                const { x, y, width, height } = el.getBoundingClientRect()
                return document.elementFromPoint(x + width / 2, y + height / 2) === el
            }),
        ).toBe(true)
        await files.getByRole('button', { name: '清除示例文件' }).press('Enter')
        await expect(input).toBeFocused()
        await expect(choose).toHaveCSS('outline-style', 'solid')
        await expect(input).toHaveValue('')
        await expect(files.getByText('未选取示例文件')).toBeVisible()
        const [mouseChooser] = await Promise.all([page.waitForEvent('filechooser'), input.click()])
        await mouseChooser.setFiles(attachment)
        await expect(files.getByRole('button', { name: '清除示例文件' })).toBeVisible()
        const fold = await show('Disclosure', '折叠区')
        const trigger = fold.getByText('查看统计口径')
        await trigger.press('Space')
        await expect(fold.getByText('仅统计当前范围内已完成的记录。')).toBeVisible()
        await trigger.press('Enter')
        await expect(fold.getByText('仅统计当前范围内已完成的记录。')).toBeHidden()
        const confirm = await show('ConfirmDialog', '确认弹窗')
        const opener = confirm.getByRole('button', { name: '打开确认弹窗' })
        await opener.press('Enter')
        await expect(confirm.getByRole('button', { name: '保留示例' })).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(opener).toBeFocused()
        await opener.press('Enter')
        await confirm.getByRole('button', { name: '确认清除' }).press('Enter')
        await expect(confirm.getByRole('status')).toHaveText('已确认示例操作。')
        const table = await show('DataTable', '数据表')
        await expect(table.getByRole('row', { name: '下午 0 -2' })).toBeVisible()
        expect(await table.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
        const progress = await show('ProgressIndicator', '进度指示')
        await progress.getByRole('slider').press('ArrowRight')
        await expect(progress.getByRole('progressbar', { name: '示例总体进度' })).toHaveAttribute('aria-valuenow', '66')
    },
)

test(
    'queue finishes open independently and the count example retains arrow-key editing without an outer focus ring',
    { tag: '@components' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        await openComponentGallery(page)
        const search = page.getByRole('searchbox', { name: '搜索组件' })
        const nav = page.getByRole('navigation', { name: '组件分类' })
        await search.fill('QueueItem')
        await nav.getByRole('button', { name: 'QueueItem', exact: true }).click()
        const queue = componentPreview(page, '队列条目 · QueueItem')
        const triggers = queue.getByRole('button', { name: /检查同步范围/ })
        await expect(triggers).toHaveCount(3)
        await triggers.nth(1).press('Enter')
        await expect(triggers.nth(0)).toHaveAttribute('aria-expanded', 'false')
        await expect(triggers.nth(1)).toHaveAttribute('aria-expanded', 'true')
        const toggle = triggers.nth(1)
        const panel = queue.locator(`[id="${await toggle.getAttribute('aria-controls')}"]`)
        await expect(toggle.locator('svg')).toHaveCSS('transition-duration', '0s')
        await expect(panel.getByRole('button', { name: '查看详情' })).toBeVisible()
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await panel.evaluate((el) =>
            el.addEventListener('transitionrun', (event) => {
                if (event instanceof TransitionEvent && event.propertyName === 'grid-template-rows')
                    el.dataset.slid = 'true'
            }),
        )
        await toggle.press('Enter')
        await expect(panel).toHaveAttribute('inert', '')
        await expect(panel).toHaveAttribute('data-slid', 'true')
        await expect(panel).toBeHidden()
        await expect(toggle).toBeFocused()
        expect(await queue.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
        await search.fill('CountBadge')
        await nav.getByRole('button', { name: 'CountBadge', exact: true }).click()
        const badge = componentPreview(page, '计数徽标 · CountBadge')
        const input = badge.getByRole('spinbutton', { name: '徽标数值' })
        await input.fill('7')
        await input.press('ArrowUp')
        await expect(badge.getByText('8', { exact: true })).toBeVisible()
        await expect(input).toHaveCSS('outline-style', 'none')
        await expect(input).toHaveCSS('box-shadow', 'none')
    },
)

test('双指标趋势图支持独立查看、逐点读数和原始数据表', { tag: '@components' }, async ({ page }) => {
    await page.setViewportSize(minimumViewport)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await openComponentGallery(page)
    await page.getByRole('searchbox', { name: '搜索组件' }).fill('TrendChart')
    await page
        .getByRole('navigation', { name: '组件分类' })
        .getByRole('button', { name: 'TrendChart', exact: true })
        .click()
    const preview = componentPreview(page, '双指标趋势图 · TrendChart')
    const chart = preview.getByRole('figure', { name: '访问与下单' })
    const slider = chart.getByRole('slider')
    await expect(slider).toHaveAttribute('aria-valuetext', '12/23 · 访问量 75 · 订单量 28')
    await slider.press('ArrowLeft')
    await expect(slider).toHaveAttribute('aria-valuetext', '12/22 · 访问量 80 · 订单量 24')
    await chart.getByRole('button', { name: '访问量' }).press('Enter')
    await expect(chart.locator('.bars')).toHaveCount(0)
    await expect(chart.locator('svg')).toBeVisible()
    await chart.getByRole('button', { name: '访问量' }).press('Enter')
    await expect(chart.locator('.bars')).toBeVisible()
    await chart.getByText('查看图表数据', { exact: true }).press('Enter')
    await expect(chart.getByRole('row')).toHaveCount(15)
    await expect(chart.getByRole('row').nth(6)).toContainText('缺失')
    await preview.getByRole('radio', { name: '大计数' }).check()
    await expect(chart.getByRole('row').last()).toContainText('75000')
    expect(await chart.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await preview.getByRole('radio', { name: '无数据' }).check()
    await expect(chart.getByText('暂无图表数据')).toBeVisible()
})
