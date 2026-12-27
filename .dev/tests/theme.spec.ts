import { expect, test, type Locator, type Page } from '@playwright/test'
import { minimumViewport } from './fixtures/desktop-viewport'

import { openComponentGallery } from './fixtures/component-gallery'

import { palettes } from '../../app/src/features/settings/theme-catalog'
import { defaults, draftFor, parseAppearance } from '../../app/src/features/settings/theme-appearance'

const storageKey = 'aye.settings.theme'
const primaryNav = (page: Page) => page.getByRole('navigation', { name: '一级导航', exact: true })
const settings = (page: Page) => page.getByRole('region', { name: '外观主题' })

async function openSettings(page: Page) {
    await primaryNav(page).getByRole('button', { name: '设置', exact: true }).click()
    await expect(settings(page)).toBeVisible()
}

function iconColors(icon: Locator, layers: ['stroke', 'fill'] | ['fill', 'stroke']) {
    return icon.evaluate(
        (el, properties) =>
            properties.map((property) =>
                getComputedStyle(el.querySelector(`path[${property}]`)!).getPropertyValue(property),
            ),
        layers,
    )
}

function toggleIconColors(page: Page) {
    return iconColors(page.locator('.workspace .sidebar-toggle svg'), ['stroke', 'fill'])
}

function luminance(color: string) {
    const bytes = color.startsWith('#')
        ? color.match(/[a-f0-9]{2}/gi)?.map((pair) => parseInt(pair, 16))
        : color
              .match(/^rgb\((\d+), (\d+), (\d+)\)$/)
              ?.slice(1)
              .map(Number)
    if (bytes?.length !== 3) throw new Error(`Expected a solid sRGB color: ${color}`)
    const channels = bytes.map((value) => value / 255)
    return channels.reduce(
        (value, channel, index) =>
            value +
            [0.2126, 0.7152, 0.0722][index] *
                (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4),
        0,
    )
}

test(
    'all palettes match live surfaces and can revert without remounting',
    { tag: '@settings.appearance' },
    async ({ page }) => {
        await page.goto('/')
        await openSettings(page)
        const shell = page.locator('.workspace')
        const instance = await settings(page).elementHandle()
        const main = shell.locator('.shell-main')
        const rail = shell.locator('.rail-nav')
        const gray = await rail.evaluate((el) => getComputedStyle(el).backgroundImage)
        const light = [
            'stone',
            'mist',
            'seal',
            'letterpress',
            'atlas',
            'kintsugi',
            'mint',
            'cobalt',
            'apricot',
            'iris',
            'porcelain',
            'bamboo',
            'oat',
        ]
        const dark = [
            'nacre',
            'sodium',
            'melon',
            'aurora',
            'malachite',
            'carbon',
            'cocoa',
            'vermilion',
            'dunhuang',
            'frost',
            'dusk',
            'lime',
        ]
        const ids = [...light, ...dark]
        await expect(settings(page).getByRole('radiogroup', { name: '外观主题' }).getByRole('radio')).toHaveCount(
            ids.length,
        )
        const swatches = settings(page).locator('.theme-swatch')
        await expect(settings(page).locator('.plate-no')).toHaveText(ids.map((_, i) => String(i + 1).padStart(2, '0')))
        expect(
            await swatches.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-aye-swatch'))),
        ).toEqual(ids)
        expect(await swatches.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-aye-mode')))).toEqual([
            ...light.map(() => 'light'),
            ...dark.map(() => 'dark'),
        ])
        const stone = settings(page).getByRole('radio', { name: '01 原岩灰' })
        await expect(stone).toBeChecked()
        const all = new Set<string>()
        const illustrations = new Set<string>()
        const iconTones = new Set<string>()
        const railSettings = shell.locator('.rail-settings svg')
        const readRailColors = () => iconColors(railSettings, ['fill', 'stroke'])
        const defaultRail = await readRailColors()
        const scrollbarColors = new Set<string>()
        for (const palette of palettes) {
            const tile = settings(page).locator('[data-aye-swatch="' + palette.id + '"]')
            const colors = await tile.evaluate((el) => {
                const probe = document.createElement('span')
                el.append(probe)
                function background(token: string) {
                    probe.style.background = 'var(' + token + ')'
                    return getComputedStyle(probe).backgroundImage
                }
                const rail = background('--zj-rail-dark')
                const key = background('--zj-rail-selected')
                probe.remove()
                const canvas = getComputedStyle(el.querySelector('.swatch-canvas')!)
                return {
                    frame: getComputedStyle(el).backgroundColor,
                    canvas: canvas.backgroundColor,
                    finish: canvas.backgroundImage,
                    rail,
                    key,
                }
            })
            expect(colors.finish).toContain('data:image/svg')
            illustrations.add(colors.finish)
            all.add(colors.canvas)
            await tile.click()
            await expect(page.locator('html')).toHaveAttribute('data-aye-theme', palette.id)
            await expect(
                settings(page)
                    .locator('.theme-label')
                    .filter({ has: page.locator('[data-aye-swatch="' + palette.id + '"]') })
                    .getByRole('radio'),
            ).toBeChecked()
            await expect(shell).toHaveCSS('color-scheme', palette.mode)
            await expect(page.locator('html')).toHaveCSS('background-color', colors.frame)
            await expect(main).toHaveCSS('background-color', colors.canvas)
            const scrollbar = await main.evaluate(
                (el) => getComputedStyle(el, '::-webkit-scrollbar-thumb').backgroundColor,
            )
            expect(scrollbar, palette.id).toMatch(/ \/ 0\.5\)$/)
            scrollbarColors.add(scrollbar)
            await expect(main).not.toHaveCSS('background-image', /data:image\/svg/)
            await expect(settings(page)).toHaveCSS('background-color', colors.frame)
            await expect(rail).toHaveCSS('background-image', colors.rail)
            await expect(shell.locator('.rail-settings')).toHaveCSS('background-image', colors.key)
            const tones = await toggleIconColors(page)
            const selectedTones = await readRailColors()
            expect(tones[0], palette.id).not.toBe(tones[1])
            expect(selectedTones[0], palette.id).not.toBe(selectedTones[1])
            if (palette.id !== 'stone') expect(selectedTones, palette.id).not.toEqual(defaultRail)
            iconTones.add(tones.join(','))
            expect(await instance?.evaluate((element) => element.isConnected)).toBe(true)
        }
        expect(all.size).toBe(ids.length)
        expect(illustrations.size).toBe(ids.length)
        expect(scrollbarColors.size).toBeGreaterThan(1)
        expect(iconTones.size).toBe(ids.length)
        await page.reload()
        await expect(page.locator('html')).toHaveAttribute('data-aye-theme', 'lime')
        await openSettings(page)
        await expect(settings(page).getByRole('radio', { name: '25 青柠石墨' })).toBeChecked()
        const stoneSwatch = settings(page).locator('[data-aye-swatch="stone"]')
        await expect(stoneSwatch).toHaveCSS('color-scheme', 'light')
        await expect(stoneSwatch).toHaveCSS('background-color', 'rgb(168, 168, 168)')
        await expect(stoneSwatch.locator('.swatch-canvas')).toHaveCSS('background-image', /data:image\/svg/)
        const fantasyShade = primaryNav(page)
            .getByRole('button', { name: '梦幻助手', exact: true })
            .locator('stop')
            .first()
        await expect(fantasyShade).toHaveCSS('stop-color', /\/ 0\.82\)$/)
        await stoneSwatch.click()
        await expect(stone).toBeChecked()
        await expect(main).toHaveCSS('background-color', 'rgb(163, 163, 163)')
        await expect(rail).toHaveCSS('background-image', gray)
        expect(await toggleIconColors(page)).toEqual(['rgb(86, 86, 86)', 'rgb(23, 23, 23)'])
        expect(await readRailColors()).toEqual(defaultRail)
    },
)

test(
    'illustrations default to Home and respect an explicit background across restarts',
    { tag: '@settings.appearance' },
    async ({ page }) => {
        await page.goto('/')
        const main = page.locator('.workspace .shell-main')
        await expect(main).toHaveCSS('background-image', /data:image\/svg/)
        await openSettings(page)
        await settings(page).locator('[data-aye-swatch="dunhuang"] .swatch-canvas').click()
        await primaryNav(page).getByRole('button', { name: '工作台', exact: true }).click()
        await expect(main).toHaveCSS('background-image', /data:image\/svg/)
        await page.getByRole('button', { name: '笔记文档', exact: true }).click()
        await expect(page.getByRole('region', { name: '笔记工作区' })).toBeVisible()
        await expect(main).not.toHaveCSS('background-image', /data:image\/svg/)
        await expect(page.locator('html')).toHaveAttribute('data-aye-theme', 'dunhuang')
        await openSettings(page)
        const launch = settings(page).getByRole('button', { name: '管理外观' })
        const editor = page.locator('dialog.appearance')
        const wall = editor.getByRole('combobox', { name: '背景与质感' })
        for (const [before, choice, expected] of [
            ['illustration', 'native', /radial-gradient/],
            ['native', 'plain', 'none'],
            ['plain', 'illustration', /data:image\/svg/],
        ] as const) {
            await launch.click()
            await editor.getByRole('tab', { name: '背景与质感' }).click()
            await expect(wall).toHaveValue(before)
            if (choice === 'illustration') await editor.getByRole('button', { name: '恢复本组' }).click()
            else await wall.selectOption(choice)
            await expect(wall).toHaveValue(choice)
            await editor.getByRole('button', { name: '保存外观' }).click()
            await expect(editor).not.toBeVisible()
            await page.reload()
            await expect(main).toHaveCSS('background-image', expected)
            if (choice !== 'illustration') await expect(main).not.toHaveCSS('background-image', /data:image\/svg/)
            await openSettings(page)
        }
        expect(await page.evaluate((key) => localStorage.getItem(key), appearanceKey)).toBeNull()
    },
)

test(
    'home surfaces, icons and note tools follow light and dark themes',
    { tag: ['@home', '@notes', '@home.composer', '@home-notes.display', '@core.theme'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        const rail = primaryNav(page)
        const home = page.getByRole('region', { name: '首页', exact: true })
        const cardIcons = home.locator('.section-mark svg path[stroke]')
        const searchIcon = home.locator('.search-submit svg path[stroke]').first()
        const readColors = (paths: Locator) =>
            paths.evaluateAll((elements) => elements.map((el) => getComputedStyle(el).stroke))
        const readSurface = (locator: Locator) =>
            locator.evaluate((el) => {
                const { backgroundColor, backgroundImage, boxShadow, borderRadius } = getComputedStyle(el)
                return { backgroundColor, backgroundImage, boxShadow, borderRadius }
            })
        const stone = await readColors(cardIcons)
        expect(stone.length).toBeGreaterThan(4)
        const searchStone = await readColors(searchIcon)
        const variants = new Set([stone.join(',')])

        for (const theme of ['seal', 'nacre', 'stone']) {
            await openSettings(page)
            await settings(page).locator(`[data-aye-swatch="${theme}"]`).click()
            const panelColor = await settings(page).evaluate((el) => getComputedStyle(el).backgroundColor)
            const segment = await readSurface(
                page.locator('.language-settings .segmented-control.is-light .segment-slider'),
            )
            await rail.getByRole('button', { name: '工作台', exact: true }).press('Enter')
            await expect(home).toBeVisible()
            const cardColors = await home
                .locator('.dashboard-card')
                .evaluateAll((cards) =>
                    cards.map((card) => getComputedStyle(card.closest('.surface-panel')!).backgroundColor),
                )
            expect(cardColors).toEqual(Array(4).fill(panelColor))
            await expect(home.getByRole('search')).toHaveCSS('background-image', 'none')
            expect(await readSurface(home.locator('.modes [aria-pressed=true]'))).toEqual(segment)
            const colors = await readColors(cardIcons)
            const search = await readColors(searchIcon)
            if (theme === 'stone') {
                expect(colors).toEqual(stone)
                expect(search).toEqual(searchStone)
                continue
            }
            expect(colors).not.toEqual(stone)
            expect(search).not.toEqual(searchStone)
            variants.add(colors.join(','))
            await page.getByRole('button', { name: '笔记文档', exact: true }).press('Enter')
            const directoryToggle = page.locator('.notes-page .directory-toggle svg path[stroke]')
            await expect(directoryToggle).toBeVisible()
            await expect(directoryToggle).toHaveCSS('stroke', /color\(srgb /)
        }
        expect(variants.size).toBe(3)
    },
)

test(
    'selected note text stays readable in every palette',
    { tag: ['@notes.editor', '@core.theme'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        await page.getByRole('button', { name: '笔记文档', exact: true }).click()
        await page.getByRole('region', { name: '文件夹内容' }).getByRole('button', { name: '新增文档' }).click()
        const editor = page.locator('.cm-content')
        await editor.fill('## 开发计划\n\n- 优化笔记选区\n- 检查 **标题** 与正文')
        const range = page.locator('.cm-selectionBackground').first()
        for (const mode of ['编辑', '源码', '阅读模式']) {
            if (mode !== '编辑') await page.getByRole('button', { name: mode, exact: true }).click()
            const reading = mode === '阅读模式'
            if (reading) {
                await page
                    .locator('.note-reading .md-content')
                    .evaluate((el) => window.getSelection()!.selectAllChildren(el))
            } else {
                await editor.press('Control+a')
                await expect(range).toBeVisible()
            }
            const samples = await page
                .locator(reading ? '.note-reading h2' : '.cm-line')
                .first()
                .evaluate((line, themes) => {
                    const layer = line.closest('.cm-editor')?.querySelector('.cm-selectionBackground')
                    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
                    function rgb(color: string) {
                        ctx.clearRect(0, 0, 1, 1)
                        ctx.fillStyle = color
                        ctx.fillRect(0, 0, 1, 1)
                        const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
                        if (a !== 255) throw new Error('Missing solid selection color: ' + color)
                        return `rgb(${r}, ${g}, ${b})`
                    }
                    const root = document.documentElement
                    const { ayeTheme, ayeMode } = root.dataset
                    try {
                        return themes.map(({ id, mode }) => {
                            Object.assign(root.dataset, { ayeTheme: id, ayeMode: mode })
                            const selection = getComputedStyle(line, '::selection')
                            const bg = layer ? getComputedStyle(layer).backgroundColor : selection.backgroundColor
                            return {
                                id,
                                ink: rgb(selection.color),
                                background: rgb(bg),
                                paper: rgb(getComputedStyle(line).getPropertyValue('--zj-surface')),
                            }
                        })
                    } finally {
                        Object.assign(root.dataset, { ayeTheme, ayeMode })
                    }
                }, palettes)
            for (const { id, ink, background, paper } of samples) {
                const [low, high] = [luminance(ink), luminance(background)].sort((a, b) => a - b)
                expect.soft((high + 0.05) / (low + 0.05), mode + ' ' + id).toBeGreaterThanOrEqual(4.5)
                expect.soft(background, mode + ' ' + id).not.toBe(paper)
            }
        }
    },
)

test(
    'each palette keeps text, code comments, button states and rail glyphs readable',
    { tag: '@core.theme' },
    async ({ page }) => {
        await page.goto('/')
        await openSettings(page)
        const samples = await settings(page)
            .locator('.theme-swatch')
            .evaluateAll((nodes) => {
                // Resolve color-mix() and composite the translucent code block over the note paper.
                const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
                return nodes.flatMap((el) => {
                    const style = getComputedStyle(el)
                    function paint(...tokens: string[]) {
                        ctx.clearRect(0, 0, 1, 1)
                        for (const token of tokens) {
                            const color = style.getPropertyValue('--' + token).trim()
                            if (!CSS.supports('color', color)) throw new Error(`Invalid ${token}: ${color}`)
                            ctx.fillStyle = color
                            ctx.fillRect(0, 0, 1, 1)
                        }
                        const [red, green, blue] = ctx.getImageData(0, 0, 1, 1).data
                        return `rgb(${red}, ${green}, ${blue})`
                    }
                    const sample = (ink: string, surface: string, minimum = 4.5, base?: string) => ({
                        theme: el.getAttribute('data-aye-swatch'),
                        ink,
                        surface,
                        minimum,
                        fg: paint(ink),
                        bg: base ? paint(base, surface) : paint(surface),
                    })
                    const pairs = ['zj-main-surface', 'zj-surface', 'zj-select-menu'].flatMap((bg) => [
                        sample('zj-ink', bg),
                        sample('zj-muted', bg),
                        sample('zj-focus', bg, 3),
                    ])
                    pairs.push(sample('zj-muted', 'zj-control-track', 4.5, 'zj-surface'))
                    for (const tone of ['success', 'pending', 'warning', 'danger', 'neutral']) {
                        pairs.push(sample(`zj-status-${tone}-ink`, `zj-status-${tone}-surface`))
                    }
                    pairs.push(sample('zj-status-danger-ink', 'zj-field-invalid-focus'))
                    for (const state of ['surface', 'hover', 'pressed']) {
                        pairs.push(sample('zj-button-primary-ink', 'zj-button-primary-' + state))
                        if (style.getPropertyValue('--zj-icon-on-primary'))
                            pairs.push(sample('zj-icon-on-primary', 'zj-button-primary-' + state, 3))
                    }
                    if (style.getPropertyValue('--zj-rail-current-ink'))
                        pairs.push(sample('zj-rail-current-ink', 'aye-rail-key'))
                    if (style.getPropertyValue('--aye-key-light'))
                        pairs.push(sample('zj-rail-current-ink', 'aye-key-light'))
                    if (style.getPropertyValue('--aye-nav-tint')) pairs.push(sample('zj-ink', 'aye-nav-tint'))
                    if (el.getAttribute('data-aye-swatch') !== 'stone') {
                        for (const ink of ['zj-sidebar-icon-outline', 'zj-sidebar-icon-detail']) {
                            for (const bg of ['zj-surface', 'zj-main-surface', 'zj-select-menu'])
                                pairs.push(sample(ink, bg, 3))
                            if (style.getPropertyValue('--aye-nav-tint')) pairs.push(sample(ink, 'aye-nav-tint', 3))
                        }
                        for (const ink of ['zj-rail-icon', 'zj-rail-icon-active', 'zj-rail-icon-outline']) {
                            pairs.push(sample(ink, 'aye-rail', 3), sample(ink, 'zj-rail-hover', 3))
                        }
                        pairs.push(sample('zj-rail-current-icon-outline', 'aye-rail-key', 3))
                        if (style.getPropertyValue('--aye-key-light'))
                            pairs.push(sample('zj-rail-current-icon-outline', 'aye-key-light', 3))
                    }
                    return pairs
                })
            })
        for (const { theme, ink, surface, fg, bg, minimum } of samples) {
            const lum = [luminance(fg), luminance(bg)]
            expect
                .soft((Math.max(...lum) + 0.05) / (Math.min(...lum) + 0.05), `${theme}: ${ink} on ${surface}`)
                .toBeGreaterThanOrEqual(minimum)
        }
    },
)

test(
    'dark theme keeps Agent settings and chart markers readable against their own surfaces',
    { tag: ['@agent', '@components', '@agent.engine', '@core.theme'] },
    async ({ page }) => {
        await page.addInitScript((key) => localStorage.setItem(key, 'nacre'), storageKey)
        await page.goto('/')
        const rail = primaryNav(page)
        const assertContrast = async (marker: Locator, minimum: number) => {
            await expect(marker).toBeVisible()
            const [fg, bg] = await marker.evaluate((el) => {
                const style = getComputedStyle(el)
                return [style.color, style.backgroundColor]
            })
            const lum = [luminance(fg), luminance(bg)]
            expect
                .soft((Math.max(...lum) + 0.05) / (Math.min(...lum) + 0.05), `${fg} on ${bg}`)
                .toBeGreaterThanOrEqual(minimum)
        }

        await rail.getByRole('button', { name: 'Agent', exact: true }).click()
        await assertContrast(page.getByRole('region', { name: '运行环境', exact: true }), 4.5)

        await openComponentGallery(page)
        const search = page.getByRole('searchbox', { name: '搜索组件' })
        for (const [name, id, selector] of [
            ['点阵分布图', 'DotDistributionChart', '.current-marker'],
            ['等距柱状图', 'IsometricBarChart', '.now-marker'],
        ]) {
            await search.fill(name)
            await page.getByRole('button', { name: id, exact: true }).click()
            await assertContrast(
                page.getByRole('region', { name: `${name} · ${id} · 交互预览`, exact: true }).locator(selector),
                4.5,
            )
        }
    },
)

test(
    'retired preferences fall back; keyboard preview fits the narrow, reduced-motion shell',
    { tag: '@core.theme' },
    async ({ page }) => {
        await page.addInitScript((key) => {
            if (localStorage.getItem(key) === null) localStorage.setItem(key, 'desert-orbit')
        }, storageKey)
        await page.setViewportSize(minimumViewport)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        await openSettings(page)
        await expect(page.locator('html')).toHaveAttribute('data-aye-theme', 'stone')
        const stone = settings(page).getByRole('radio', { name: '01 原岩灰' })
        await expect(stone).toBeChecked()
        const baseIcon = await toggleIconColors(page)
        await stone.press('ArrowRight')
        const next = settings(page).getByRole('radio', { name: '02 雾蓝暖灰' })
        await expect(next).toBeFocused()
        await expect(next).toBeChecked()
        expect(await toggleIconColors(page)).not.toEqual(baseIcon)
        const tile = settings(page).locator('label:has(input:checked) .theme-tile')
        await expect(tile).toHaveCSS('outline-style', 'solid')
        await expect(tile).toHaveCSS('transition-duration', '0s')
        await page.reload()
        await expect(page.locator('html')).toHaveAttribute('data-aye-theme', 'mist')
        await expect(page.locator('.shell-main')).toHaveCSS('background-color', 'rgb(224, 216, 213)')
        await openSettings(page)
        await expect(next).toBeChecked()
        await next.press('ArrowLeft')
        await stone.press('ArrowLeft')
        const last = settings(page).getByRole('radio', { name: '25 青柠石墨' })
        await expect(last).toBeFocused()
        await expect(last).toBeChecked()
        expect(await toggleIconColors(page)).not.toEqual(baseIcon)
        await expect(tile).toBeInViewport()
        expect(await settings(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    },
)

test(
    'desktop keeps a transparent gutter and dialogs and portalled bookmark menus use the live theme',
    { tag: '@core.theme' },
    async ({ page }) => {
        await page.addInitScript((key) => {
            localStorage.setItem(key, 'nacre')
            Object.assign(window, {
                isTauri: true,
                __TAURI_INTERNALS__: {
                    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
                    transformCallback: () => 1,
                    invoke: async (command: string) => (command === 'plugin:event|listen' ? 1 : false),
                },
            })
        }, storageKey)
        await page.goto('/')
        await expect(page.locator('.workbench')).toHaveClass(/is-desktop/)
        await expect(page.locator('html')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
        await expect(page.locator('.workbench')).toHaveCSS('background-image', 'none')
        await page.getByRole('button', { name: '新增书签' }).click()
        const dialog = page.getByRole('dialog', { name: '新增书签' })
        await expect(dialog).toHaveCSS('background-color', 'rgb(48, 58, 58)')
        await dialog.getByRole('textbox', { name: '书签名称' }).fill('换肤测试书签')
        await dialog.getByRole('textbox', { name: '书签网址' }).fill('https://example.com')
        await dialog.getByRole('button', { name: '保存' }).click()
        await page.getByRole('button', { name: '换肤测试书签' }).press('Shift+F10')
        const menu = page.getByRole('menu', { name: '书签操作' })
        await expect(menu).toHaveCSS('background-color', 'rgb(48, 58, 58)')
        await expect(menu.getByRole('menuitem', { name: '修改书签' })).toBeFocused()
    },
)

test('storage errors do not prevent switching themes or using flyouts', { tag: '@core.theme' }, async ({ page }) => {
    await page.addInitScript(() => {
        const setItem = Storage.prototype.setItem
        Storage.prototype.setItem = function (key, value) {
            if (key === 'aye.settings.theme') throw new DOMException('Storage disabled', 'SecurityError')
            return setItem.call(this, key, value)
        }
    })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await openSettings(page)
    await expect(page.locator('html')).toHaveAttribute('data-aye-theme', 'stone')
    await settings(page).getByText('宣纸朱印', { exact: true }).click()
    await expect(page.locator('.shell-main')).toHaveCSS('background-color', 'rgb(245, 238, 224)')
    const tones = await toggleIconColors(page)
    await page.getByRole('button', { name: '收起侧栏' }).click()
    expect(await toggleIconColors(page)).toEqual(tones)
    const rail = primaryNav(page)
    await rail.getByRole('button', { name: '梦幻助手', exact: true }).hover()
    const flyout = rail.locator('.hover-flyout:popover-open')
    await expect(flyout).toHaveCSS('background-color', 'rgb(247, 241, 231)')
    expect(await iconColors(flyout.locator('.nav-item svg').last(), ['fill', 'stroke'])).toEqual(tones)

    await openComponentGallery(page, 'Enter')
    await page.getByRole('navigation', { name: '组件分类' }).getByRole('button', { name: '图标资源' }).press('Enter')
    const gallery = page.getByRole('list', { name: '双灰阶图标列表' })
    const toggle = gallery.getByRole('listitem').filter({ hasText: 'SidebarToggleIcon' }).first().locator('svg')
    expect(await iconColors(toggle, ['stroke', 'fill'])).toEqual(tones)
})

test(
    'switching palettes preserves an open form and keeps nested previews isolated',
    { tag: '@settings.appearance' },
    async ({ page }) => {
        await page.goto('/')
        await openSettings(page)
        const field = page.locator('.service-card input').first()
        await field.fill('https://draft.example')
        const preview = settings(page).locator('[data-aye-swatch="seal"]')
        const sample = () =>
            preview.evaluate((el) => {
                const style = getComputedStyle(el)
                return [
                    style.colorScheme,
                    style.backgroundColor,
                    ...['--aye-home-finish', '--aye-nav-tint', '--zj-panel-shadow'].map((property) =>
                        style.getPropertyValue(property),
                    ),
                ]
            })
        const before = await sample()
        for (const id of ['vermilion', 'bamboo', 'stone']) {
            await settings(page).locator(`[data-aye-swatch="${id}"]`).click()
            expect(await sample()).toEqual(before)
            await expect(field).toHaveValue('https://draft.example')
        }
    },
)

test(
    'quick themes still work if the appearance editor fails to load',
    { tag: ['@production', '@settings.appearance'] },
    async ({ page }) => {
        await page.route(/AppearanceDialog-.*\.js$/, (route) => route.fulfill({ status: 503 }))
        await page.goto('/')
        await openSettings(page)
        await settings(page).getByRole('button', { name: '管理外观' }).click()
        await expect(settings(page).getByRole('alert')).toContainText('外观编辑器加载失败')
        await settings(page).locator('[data-aye-swatch="nacre"]').click()
        await expect(page.locator('html')).toHaveAttribute('data-aye-theme', 'nacre')
    },
)

test(
    'appearance library previews every preset and scene without changing the active theme',
    { tag: '@settings.appearance' },
    async ({ page }) => {
        test.setTimeout(65000)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        await openSettings(page)
        const launch = settings(page).getByRole('button', { name: '管理外观' })
        await expect(settings(page).locator('.swatch-strip i')).toHaveCount(8 * palettes.length)
        await launch.click()
        const dialog = page.getByRole('dialog', { name: '管理外观' })
        const scene = dialog.locator('.scene')
        await expect(dialog.getByRole('searchbox')).toHaveCount(0)
        await expect(dialog.getByRole('tab')).toHaveText(['主题色卡', '背景与质感', '字体排版'])
        await expect(dialog.locator('.buttons [role=status]')).toBeEmpty()
        const images = (locator: Locator) =>
            locator.evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundImage))
        expect(await images(dialog.locator('.land'))).toEqual(await images(settings(page).locator('.swatch-canvas')))
        await dialog.getByText('浅色', { exact: true }).click()
        await expect(dialog.locator('.option')).toHaveCount(13)
        await dialog.getByText('深色', { exact: true }).click()
        await expect(dialog.locator('.option')).toHaveCount(12)
        await dialog.locator('.option').filter({ hasText: '黑漆螺钿' }).click()
        await expect(scene).toHaveCSS('color-scheme', 'dark')
        await dialog.getByText('全部', { exact: true }).click()
        const view = dialog.locator('.scene-tools')
        for (const theme of palettes) {
            await dialog.locator('.option').filter({ hasText: theme.no }).first().click()
            await expect(scene).toHaveAttribute('data-aye-swatch', theme.id)
            await expect(dialog.getByRole('button', { name: '保存外观' })).toBeEnabled()
            const canvas = await settings(page)
                .locator(`[data-aye-swatch="${theme.id}"] .swatch-canvas`)
                .evaluate((el) => getComputedStyle(el).backgroundColor)
            await expect(scene).toHaveCSS('background-color', canvas)
            for (const name of ['工作台', '归档', '笔记', 'Agent']) {
                await view.getByText(name, { exact: true }).click()
                if (name === '工作台') await expect(scene).toHaveCSS('background-image', /data:image\/svg/)
                else await expect(scene).not.toHaveCSS('background-image', /data:image\/svg/)
                expect(await scene.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
            }
        }
        await expect(page.locator('html')).toHaveAttribute('data-aye-theme', 'stone')
        await dialog.getByRole('button', { name: '放大预览' }).click()
        await dialog.getByRole('button', { name: '对照原版' }).focus()
        await page.keyboard.press('Escape')
        await expect(dialog).toBeVisible()
        await expect(dialog.getByRole('button', { name: '放大预览' })).toBeFocused()
        await dialog.getByRole('button', { name: '取消' }).click()
        await expect(launch).toBeFocused()
        expect(await page.evaluate((key) => localStorage.getItem(key), storageKey)).toBeNull()
    },
)

test(
    'appearance keeps actions accessible at the minimum window size and applies the chosen preset',
    { tag: '@settings.appearance' },
    async ({ page }) => {
        await page.goto('/')
        await openSettings(page)
        await settings(page).getByRole('button', { name: '管理外观' }).press('Enter')
        const dialog = page.getByRole('dialog', { name: '管理外观' })
        const library = dialog.locator('.library-host')
        await expect(library).toBeInViewport()
        await expect(library.getByRole('searchbox')).toHaveCount(0)
        await library.getByText('燕麦橙光').click()
        await expect(dialog.locator('.scene')).toHaveAttribute('data-aye-swatch', 'oat')
        await expect(library.locator('.option input:checked + .sample')).toBeInViewport({ ratio: 1 })
        const save = dialog.getByRole('button', { name: '保存外观' })
        await expect(save).toBeInViewport()
        await save.click()
        await expect(dialog).not.toBeVisible()
        await expect(page.locator('html')).toHaveAttribute('data-aye-theme', 'oat')
        await page.reload()
        await expect(page.locator('html')).toHaveAttribute('data-aye-theme', 'oat')
    },
)

const appearanceKey = 'aye.settings.appearance'

test(
    'nested appearance confirmations keep natural heights, keyboard focus and usable color controls',
    { tag: '@settings.appearance' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        await openSettings(page)
        const editor = page.locator('dialog.appearance')
        const launch = settings(page).getByRole('button', { name: '管理外观' })
        async function checkDialog(name: string, focused: string) {
            const dialog = page.getByRole('dialog', { name, exact: true })
            await expect(dialog.getByRole('button', { name: focused })).toBeFocused()
            const layout = await dialog.evaluate((el) => {
                const rect = el.getBoundingClientRect()
                const buttons = Array.from(
                    el.querySelectorAll('footer button'),
                    (button) => button.getBoundingClientRect().height,
                )
                return { height: rect.height, offset: Math.abs(rect.top + rect.height / 2 - innerHeight / 2), buttons }
            })
            expect(layout.height).toBeLessThan(240)
            expect(layout.offset).toBeLessThan(2)
            expect(layout.buttons).toHaveLength(name === '恢复当前外观？' ? 2 : 3)
            expect(layout.buttons.every((height) => height >= 28 && height <= 48)).toBe(true)
        }
        for (const viewport of [{ width: 1280, height: 900 }, minimumViewport]) {
            await page.setViewportSize(viewport)
            await launch.click()
            const field = editor.locator('.hex')
            const picker = editor.getByLabel('选择颜色', { exact: true })
            await expect(picker).toBeInViewport({ ratio: 1 })
            await editor.locator('.scale button').last().press('Space')
            await expect(editor.locator('.scale button').last()).toHaveAttribute('aria-pressed', 'true')
            await picker.fill('#123456')
            await expect(field).toHaveValue('#123456')
            await field.fill('abc')
            await expect(editor.getByRole('alert')).toContainText('六位十六进制')
            await field.press('Enter')
            await expect(field).toHaveValue('#123456')
            const reset = editor.getByRole('button', { name: '恢复默认' })
            await reset.press('Enter')
            await checkDialog('恢复当前外观？', '取消')
            await page.keyboard.press('Escape')
            await expect(reset).toBeFocused()
            const cancel = editor.getByRole('button', { name: '取消' })
            await cancel.press('Enter')
            await checkDialog('保存刚才的调整吗？', '继续编辑')
            await page.keyboard.press('Escape')
            await expect(cancel).toBeFocused()
            await expect(field).toHaveValue('#123456')
            await page.keyboard.press('Escape')
            await page.getByRole('button', { name: '放弃调整' }).click()
            await expect(launch).toBeFocused()
        }
    },
)

test(
    'appearance validates individual fields and isolates drafts per theme',
    { tag: ['@settings.appearance', '@logic'] },
    () => {
        const saved = parseAppearance({
            version: 1,
            options: {
                size: 18,
                leading: 1.3,
                strength: 0,
                angle: 360,
                from: '#aabbcc',
                to: 'url(https://example.org)',
                font: 'remote',
                depth: null,
                wall: 'gradient',
            },
            colors: { stone: { accent: '#1e2345', muted: '#123', focus: '#000000' }, missing: { ink: '#123456' } },
        })
        expect(saved.options).toEqual({
            size: 18,
            leading: 1.3,
            strength: 0,
            angle: 360,
            from: '#AABBCC',
            wall: 'gradient',
        })
        expect(saved.colors).toEqual({ stone: { accent: '#1E2345' } })
        const draft = draftFor(saved, 'stone')
        draft.colors.accent = '#FFFFFF'
        expect(draftFor(saved, 'stone').colors.accent).toBe('#1E2345')
        expect(draftFor(saved, 'mist').colors).toEqual({})
        for (const invalid of [
            null,
            [],
            { version: 2, options: { size: 18 } },
            { version: 1, options: { size: 19, leading: 1.2, angle: -1, strength: 101 } },
        ]) {
            expect(draftFor(parseAppearance(invalid), 'stone')).toEqual({ ...defaults, colors: {} })
        }
    },
)

test(
    'large English labels fit the appearance panels around both layout breakpoints',
    { tag: '@settings.appearance' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.addInitScript(() => {
            localStorage.setItem('aye.settings.language', 'en-US')
            localStorage.setItem('aye.settings.theme', 'nacre')
            localStorage.setItem(
                'aye.settings.appearance',
                JSON.stringify({
                    version: 1,
                    options: { size: 18, font: 'system', leading: 2.1, depth: 'flat', wall: 'illustration' },
                }),
            )
        })
        await page.goto('/')
        await page.locator('.rail-settings').click()
        await page.getByRole('button', { name: 'Manage appearance' }).click()
        const editor = page.locator('dialog.appearance')
        await expect(editor.locator('.scene')).toHaveCSS('font-size', '18px')
        for (const width of [minimumViewport.width, 1280, 1440, 1600]) {
            await page.setViewportSize({ width, height: minimumViewport.height })
            await expect(editor.getByRole('button', { name: 'Save appearance' })).toBeInViewport()
            for (const tab of await editor.getByRole('tab').all()) {
                await tab.click()
                const panels = editor.locator('.chips button, [role=tabpanel], .panel, .studio')
                await expect
                    .poll(() =>
                        panels.evaluateAll((nodes) => nodes.every((el) => el.scrollWidth <= el.clientWidth + 1)),
                    )
                    .toBe(true)
            }
        }
        await page.emulateMedia({ forcedColors: 'active' })
        await editor.getByRole('tab').first().press('Enter')
        await editor.locator('.chips button').first().press('Space')
        await expect(editor.locator('.chips button').first()).toHaveAttribute('aria-pressed', 'true')
        await page.keyboard.press('Escape')
        await expect(page.getByRole('button', { name: 'Manage appearance' })).toBeFocused()
    },
)

test(
    'edits stay in a draft, compare in place and restore per palette across restart',
    { tag: '@settings.appearance' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        await openSettings(page)
        const launch = settings(page).getByRole('button', { name: '管理外观' })
        await launch.click()
        const editor = page.locator('dialog.appearance')
        const preview = editor.locator('.scene')
        const field = editor.getByRole('textbox', { name: '十六进制色值' })
        await expect(field).toHaveCSS('font-family', /Nunito Variable.*Zhijian Rounded SC/)
        await expect(editor.locator('.scale button')).toHaveCount(11)
        const shade = editor.getByRole('slider', { name: '明暗微调' })
        const original = await field.inputValue()
        await shade.press('Home')
        await expect(field).not.toHaveValue(original)
        await shade.press('End')
        await expect(shade).toHaveValue('90')
        await editor.getByRole('button', { name: '恢复本组' }).click()
        await expect(field).toHaveValue(original)
        await expect(shade).toHaveValue('0')
        await field.fill('#123456')
        await expect(preview.locator('.send')).toHaveCSS('background-color', 'rgb(18, 52, 86)')
        await editor.getByRole('button', { name: '对照原版' }).click()
        await expect(preview.locator('.send')).toHaveCSS('background-color', 'rgb(66, 71, 70)')
        await editor.getByRole('button', { name: '返回预览' }).click()
        await expect(preview.locator('.send')).toHaveCSS('background-color', 'rgb(18, 52, 86)')
        await editor.locator('.option').filter({ hasText: '宣纸朱印' }).click()
        await page.getByRole('button', { name: '继续编辑' }).click()
        await expect(editor.locator('.option input:checked')).toHaveValue('stone')
        await expect(field).toHaveValue('#123456')
        await editor.getByRole('tab', { name: '背景与质感' }).click()
        const wall = editor.getByRole('combobox', { name: '背景与质感' })
        await expect(wall).toHaveValue('illustration')
        await wall.selectOption('plain')
        await expect(preview).toHaveCSS('background-image', 'none')
        await editor.getByRole('button', { name: '对照原版' }).click()
        await expect(preview).toHaveCSS('background-image', /data:image\/svg/)
        await editor.getByRole('button', { name: '返回预览' }).click()
        await expect(preview).toHaveCSS('background-image', 'none')
        await wall.selectOption('illustration')
        await editor.getByRole('combobox', { name: '面板阴影' }).selectOption('flat')
        await expect(preview).toHaveCSS('background-image', /data:image\/svg/)
        await editor.getByRole('tab', { name: '字体排版' }).click()
        await editor.getByRole('combobox').selectOption('serif')
        await editor.getByRole('slider').first().press('End')
        await editor.locator('.scene-tools').getByText('笔记').click()
        await expect(preview).not.toHaveCSS('background-image', /data:image\/svg/)
        await expect(preview.locator('.reading')).toHaveCSS('font-family', /SimSun/)
        expect(await page.evaluate((key) => localStorage.getItem(key), appearanceKey)).toBeNull()
        await editor.getByRole('button', { name: '保存外观' }).click()
        await expect(launch).toBeFocused()
        await page.reload()
        const shell = page.locator('.workspace')
        await expect(shell).toHaveCSS('font-size', '18px')
        await expect(shell.locator('.shell-main')).toHaveCSS('background-image', /data:image\/svg/)
        await expect(shell.locator('.search-form')).toHaveCSS('background-color', 'rgb(183, 185, 184)')
        await openSettings(page)
        const selected = page.locator('.theme-swatch[data-aye-swatch="stone"]')
        await expect(selected.locator('.swatch-strip i').nth(5)).toHaveCSS('background-color', 'rgb(66, 71, 70)')
        await expect(settings(page)).toHaveCSS('box-shadow', 'none')
        const accent = () =>
            shell.evaluate((el) => getComputedStyle(el).getPropertyValue('--zj-button-primary-surface').trim())
        expect(await accent()).toBe('#123456')
        await settings(page).locator('[data-aye-swatch="seal"]').click()
        expect(await accent()).not.toBe('#123456')
        await expect(shell).toHaveCSS('font-size', '18px')
        await selected.click()
        expect(await accent()).toBe('#123456')
        await launch.click()
        await editor.locator('.scene-tools').getByText('笔记').click()
        await editor.getByRole('button', { name: '对照原版' }).click()
        await expect(preview.locator('.reading')).toHaveCSS('font-size', '15px')
        await expect(preview.locator('.reading')).not.toHaveCSS('font-family', /SimSun/)
        await expect(preview.locator('.reading')).not.toHaveCSS('box-shadow', 'none')
        await editor.getByRole('button', { name: '恢复默认' }).click()
        await page.getByRole('dialog', { name: '恢复当前外观？' }).getByRole('button', { name: '恢复默认' }).click()
        await editor.getByRole('button', { name: '保存外观' }).click()
        await expect(shell).toHaveCSS('font-size', '14px')
        expect(await page.evaluate((key) => localStorage.getItem(key), appearanceKey)).toBeNull()
    },
)

test(
    'insufficient contrast stays in preview and abandoning changes leaves the original intact',
    { tag: '@settings.appearance' },
    async ({ page }) => {
        await page.goto('/')
        await openSettings(page)
        await settings(page).getByRole('button', { name: '管理外观' }).click()
        const dialog = page.locator('.appearance')
        await dialog.getByRole('button', { name: '调整正文', exact: true }).click()
        await dialog.locator('.hex').fill('#A8A8A8')
        await expect(dialog.getByRole('alert')).toContainText('对比度偏低')
        await expect(dialog.getByRole('button', { name: '保存外观' })).toBeDisabled()
        await dialog.getByRole('button', { name: '恢复此项' }).click()
        await dialog.getByRole('tab', { name: '背景与质感' }).click()
        await dialog.getByRole('combobox', { name: '背景与质感' }).selectOption('gradient')
        await dialog.getByRole('textbox', { name: '起始色 HEX' }).fill('123456')
        await expect(dialog.getByLabel('起始色', { exact: true })).toHaveValue('#123456')
        await dialog.getByRole('slider').first().press('End')
        await dialog.getByRole('slider').last().press('End')
        await expect(dialog.locator('.scene')).toHaveCSS('background-image', /360deg/)
        await page.keyboard.press('Escape')
        await page.getByRole('button', { name: '放弃调整' }).click()
        await expect(dialog).not.toBeVisible()
        expect(await page.evaluate((key) => localStorage.getItem(key), appearanceKey)).toBeNull()
    },
)

test(
    'appearance preserves unknown versions and rolls back a failed second write',
    { tag: '@settings.appearance' },
    async ({ page }) => {
        await page.goto('/')
        const future = JSON.stringify({ version: 5, options: { size: 17 } })
        await page.evaluate(([key, value]) => localStorage.setItem(key, value), [appearanceKey, future])
        await page.reload()
        await openSettings(page)
        const enter = settings(page).getByRole('button', { name: '管理外观' })
        const editor = page.locator('dialog.appearance')
        const save = editor.getByRole('button', { name: '保存外观' })
        await enter.click()
        await save.click()
        await expect(editor.getByRole('alert')).toContainText('较新版本')
        await editor.getByRole('button', { name: '取消' }).click()
        expect(await page.evaluate((key) => localStorage.getItem(key), appearanceKey)).toBe(future)
        const old = JSON.stringify({
            version: 1,
            options: { font: 'system', size: 77, wall: 'url(https://example.org)' },
            colors: { stone: { accent: 'red', ink: '#111122' } },
        })
        await page.evaluate(([key, value]) => localStorage.setItem(key, value), [appearanceKey, old])
        await page.reload()
        await expect(page.locator('.workspace')).toHaveCSS('font-size', '14px')
        await expect(page.locator('.workspace')).toHaveCSS('color', 'rgb(17, 17, 34)')
        await expect(page.locator('.workspace')).toHaveCSS('font-family', /Microsoft YaHei/)
        await page.evaluate((key) => {
            const original = Storage.prototype.setItem
            Storage.prototype.setItem = function (name, value) {
                if (key === name) throw new DOMException('No space', 'QuotaExceededError')
                original.call(this, name, value)
            }
        }, storageKey)
        await openSettings(page)
        await enter.click()
        await editor.locator('.hex').fill('#123456')
        await save.click()
        await expect(editor.getByRole('alert')).toContainText('未能完整保存')
        await expect(editor.locator('.hex')).toHaveValue('#123456')
        expect(await page.evaluate((key) => localStorage.getItem(key), appearanceKey)).toBe(old)
    },
)
