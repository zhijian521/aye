import { expect, test, type Page } from '@playwright/test'
import { rail, useDesktopShell } from './fixtures/workbench'
import {
    petShortcuts,
    type PetAction,
    type PetNotice,
    type PetNoticeResponse,
    type PetDrop,
    type PetMenuLabels,
    type PetShortcut,
} from '../../app/src/contracts/pet'
import { compactViewport, minimumViewport } from './fixtures/desktop-viewport'
import { PetBehavior } from '../../app/src/features/settings/pet-behavior'

const ringSize = 288
const canvas = { width: 488, height: 488 }
const restingCat = { x: 200, y: 200, width: 88, height: 88 }
const centered = { x: 0, y: 0, size: ringSize }

async function settings(page: Page) {
    await page.goto('/')
    await rail(page).getByRole('button', { name: '设置', exact: true }).click()
    if (page.viewportSize()?.width === minimumViewport.width) {
        await rail(page).getByRole('button', { name: '通用', exact: true }).click()
    }
    await expect(page.getByRole('region', { name: '外观主题' })).toBeVisible()
    return page.getByRole('switch', { name: '桌面黑猫' })
}

test('the web workbench does not offer a native pet', async ({ page }) => {
    await expect(await settings(page)).toHaveCount(0)
})

test('desktop cat restores the preference and rolls back failed changes', async ({ page }) => {
    await useDesktopShell(page)
    await page.setViewportSize(minimumViewport)
    const calls: boolean[] = []
    await page.exposeFunction('recordPet', (enabled: boolean) => calls.push(enabled))
    await page.addInitScript(() => {
        const host = window as unknown as {
            __TAURI_INTERNALS__: { invoke: (name: string, args: { enabled: boolean }) => Promise<unknown> }
            recordPet: (enabled: boolean) => Promise<number>
        }
        const invoke = host.__TAURI_INTERNALS__.invoke
        host.__TAURI_INTERNALS__.invoke = async (name, args) => {
            if (name !== 'configure_pet') return invoke(name, args)
            if ((await host.recordPet(args.enabled)) === 1) throw Error('unavailable')
        }
    })
    const toggle = await settings(page)
    await expect(toggle).not.toBeChecked()
    await toggle.press('Space')
    await expect(page.getByText('未能更新桌面黑猫，请重试。')).toBeVisible()
    await expect(toggle).not.toBeChecked()
    await expect(toggle).toBeFocused()
    await toggle.press('Space')
    await expect(toggle).toBeChecked()
    await expect(toggle).toHaveAttribute('aria-disabled', 'false')
    await page.reload()
    await expect.poll(() => calls).toEqual([true, true, true])
    await rail(page).getByRole('button', { name: '设置', exact: true }).click()
    await rail(page).getByRole('button', { name: '通用', exact: true }).click()
    await toggle.press('Space')
    await expect(toggle).not.toBeChecked()
    await expect.poll(() => calls).toEqual([true, true, true, false])
})

test('the 88px cat keeps a clear outline and legible whiskers while breathing', async ({ page }) => {
    await page.setViewportSize(canvas)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto('/pet.html')
    await expect(page.locator('.pet svg')).toHaveCSS('filter', 'none')
    await expect(page.locator('.outline')).toHaveCount(3)
    for (const outline of await page.locator('.outline').all()) await expect(outline).toBeVisible()
    const measure = (time: number) =>
        page.locator('.whiskers').evaluate((path: SVGPathElement, ms) => {
            for (const animation of document.getAnimations()) {
                animation.pause()
                animation.currentTime = ms
            }
            const matrix = path.getScreenCTM()!
            const stroke = parseFloat(getComputedStyle(path).strokeWidth)
            return { height: path.getBoundingClientRect().height, stroke: stroke * matrix.d }
        }, time)
    const rest = await measure(0)
    const inhale = await measure(2000)
    expect(rest.stroke).toBeGreaterThanOrEqual(0.5)
    expect(inhale.height).toBeGreaterThan(rest.height)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(page.locator('.cat')).toHaveCSS('animation-name', 'none')
})

test('idle looks yield to movement, sleep and drag take priority over incidental actions', () => {
    const pet = new PetBehavior(0)
    pet.update(18000, 0.8, true, false, 0)
    expect(pet.action).toMatch(/^ear-/)
    pet.update(24000, 2, false, false, 0)
    expect(pet.action).toMatch(/^look-/)
    pet.update(24100, 2, true, false, 0)
    expect(pet.action).toBeUndefined()
    pet.update(84100, 2, false, true, -1)
    expect(pet.mood).toBe('sleeping')
    expect(pet.tucked).toBe(-1)
    pet.update(84200, 0.8, true, false, -1)
    expect(pet.mood).toBe('waking')
    expect(pet.tucked).toBe(0)
    pet.update(84900, 1.2, true, false, -1)
    expect(pet.mood).toBe('awake')
    expect(pet.near).toBe(true)
    pet.update(85000, 2, true, false, -1)
    expect(pet.tucked).toBe(0)
    pet.update(85700, 2, false, false, -1)
    expect(pet.tucked).toBe(-1)
    pet.carry(85800)
    pet.update(85900, 2, true, true, -1)
    expect(pet.tucked).toBe(0)
    expect(pet.mood).toBe('carried')
    pet.release(86000)
    pet.update(86500, 2, false, false, 1)
    expect(pet.mood).toBe('awake')
    expect(pet.tucked).toBe(0)
    pet.update(87000, 2, false, false, 1)
    expect(pet.tucked).toBe(1)
})

const menuLabels: PetMenuLabels = {
    title: '桌面黑猫',
    locale: 'zh-CN',
    actions: ['快速记笔记', '添加待办', '本地搜索', 'Agent 对话', '临时提醒', '桌宠设置'],
    captions: ['笔记', '待办', '搜索', '对话', '提醒', '设置'],
}
async function openCat(page: Page, labels = menuLabels, layout = centered, notice?: PetNotice) {
    const calls: string[] = []
    const drops: PetDrop[] = []
    const offsets: number[][] = []
    await page.setViewportSize(canvas)
    await page.exposeFunction(
        'petInvoke',
        (
            name: string,
            args: {
                finish?: boolean
                offset?: number[]
                content?: PetDrop
                close?: boolean
                action?: PetShortcut | PetNoticeResponse['action']
                token?: string
            },
        ) => {
            if (name === 'pet_gaze') return gaze
            if (name === 'pet_reminder') {
                if (args?.action && args.token === notice?.token) {
                    calls.push(args.action)
                    notice = undefined
                }
                return notice ? [notice, { x: 208, y: 288, width: 236, below: true }] : null
            }
            if (name === 'show_pet_menu') {
                calls.push(args.close ? (args.action ?? 'dismiss') : name)
                return args.close ? null : { labels, layout }
            }
            if (args?.offset) offsets.push(args.offset)
            if (args?.content) drops.push(args.content)
            calls.push(name === 'move_pet' && args.finish ? 'drop' : name)
        },
    )
    await page.addInitScript(() => {
        Object.assign(window, {
            isTauri: true,
            __TAURI_INTERNALS__: {
                metadata: { currentWindow: { label: 'pet' }, currentWebview: { label: 'pet' } },
                invoke: (window as unknown as { petInvoke: unknown }).petInvoke,
            },
        })
    })
    let gaze: [number, number, boolean, number] = [-3, 1, false, 0]
    // 减少动效时桌宠会停止视线采样，这里等待的正是视线开始跟随。
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto('/pet.html')
    const cat = page.getByRole('button', { name: 'Aye' })
    await expect(page.locator('.pupils').first()).toHaveAttribute('style', /translate\(-7/)
    const moveOnCat = (x: number, y: number) => page.mouse.move(restingCat.x + x, restingCat.y + y)
    return {
        cat,
        calls,
        drops,
        offsets,
        moveOnCat,
        setGaze(value: typeof gaze) {
            gaze = value
        },
    }
}

test(
    'the pet bubble yields to the ring without moving the cat and responds only to its own token',
    { tag: '@reminders' },
    async ({ page }) => {
        const { cat, calls } = await openCat(page, menuLabels, centered, {
            token: 'active',
            title: '按时交周报',
            time: '09:00',
            later: '10 分钟后提醒',
            complete: '完成',
            close: '关闭闹钟提醒',
        })
        const bubble = page.locator('.bubble')
        await expect(bubble).toContainText('按时交周报')
        await expect(bubble.getByRole('button', { name: '10 分钟后提醒' })).toBeVisible()
        expect(await cat.boundingBox()).toEqual(restingCat)
        await cat.click({ button: 'right' })
        await expect(page.getByRole('menu')).toBeVisible()
        await expect(bubble).toBeHidden()
        await page.keyboard.press('Escape')
        await expect(bubble).toBeVisible()
        await bubble.getByRole('button', { name: '完成' }).press('Enter')
        await expect(bubble).toBeHidden()
        expect(await cat.boundingBox()).toEqual(restingCat)
        expect(calls).toEqual(['show_pet_menu', 'dismiss', 'complete'])
    },
)

test('only a return stroke on the forehead makes the cat smile', async ({ page }) => {
    const { cat, calls, setGaze, moveOnCat } = await openCat(page)
    setGaze([0.2, -0.25, false, 0])
    await expect(cat).toHaveAttribute('data-near', '')
    for (const x of [20, 62, 24]) await moveOnCat(x, 72)
    await moveOnCat(20, 22)
    await moveOnCat(62, 22)
    await expect(cat).toHaveAttribute('data-mood', 'awake')
    await moveOnCat(24, 22)
    await expect(cat).toHaveAttribute('data-mood', 'happy')
    await expect(page.locator('.lids')).toHaveCSS('opacity', '1')
    await expect(cat).toHaveAttribute('data-mood', 'awake')
    expect(calls).toEqual([])
})

test('a tucked cat wakes in two steps and clicking it still opens the workspace', async ({ page }) => {
    const { cat, calls, setGaze } = await openCat(page)
    setGaze([3, 0, true, 1])
    await expect(cat).toHaveAttribute('data-dock', '1')
    await expect(cat).toHaveAttribute('data-mood', 'sleeping')
    await expect(page.locator('.lids')).toHaveCSS('opacity', '1')
    await cat.click({ position: { x: 68, y: 44 } })
    await expect.poll(() => calls).toEqual(['open_pet_main'])
    setGaze([0.2, 0, false, 1])
    await expect(cat).toHaveAttribute('data-mood', 'waking')
    await expect(page.locator('.lid-right')).toHaveCSS('visibility', 'hidden')
    await expect(cat).toHaveAttribute('data-dock', '0')
    await expect(cat).toHaveAttribute('data-mood', 'awake')
    setGaze([2, 0, false, -1])
    await expect(cat).toHaveAttribute('data-dock', '-1')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(cat).toHaveAttribute('data-dock', '0')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await expect(cat).toHaveAttribute('data-dock', '-1')
})

test('the isolated cat follows the cursor, distinguishes drag and honors reduced motion', async ({ page }) => {
    const { cat, calls, offsets, moveOnCat } = await openCat(page)
    await moveOnCat(22, 66)
    await page.mouse.down()
    await moveOnCat(55, 44)
    await expect(cat).toHaveAttribute('data-mood', 'carried')
    await page.mouse.up()
    await expect(cat).toHaveAttribute('data-mood', 'landing')
    await cat.click()
    await cat.press('Enter')
    await expect.poll(() => calls).toEqual(['move_pet', 'drop', 'open_pet_main', 'open_pet_main'])
    expect(offsets).toEqual([
        [0.25, 0.75],
        [0.25, 0.75],
    ])
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(page.locator('.pupils').first()).toHaveAttribute('style', /translate\(-40px, 10px\)/)
    await expect(page.locator('.eyes')).toHaveCSS('animation-name', 'none')
})

test('paw shortcuts surround a fixed-size cat on the same canvas for every action', async ({ page }, info) => {
    const { cat, calls, setGaze } = await openCat(page)
    const menu = page.getByRole('menu', { name: menuLabels.title })
    setGaze([3, 0, false, 1])
    await expect(cat).toHaveAttribute('data-dock', '1')
    for (const [index, action] of petShortcuts.entries()) {
        await cat.click({ button: 'right', position: { x: 70, y: 44 } })
        await expect(menu.getByRole('menuitem')).toHaveCount(6)
        await expect(cat).toHaveAttribute('aria-expanded', 'true')
        await expect(cat).toHaveCSS('width', '88px')
        const paw = menu.getByRole('menuitem', { name: menuLabels.actions[index] })
        await expect(paw).toHaveText(menuLabels.captions[index])
        await paw.hover()
        if (!index) {
            await menu.evaluate((el) =>
                Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished)),
            )
            await page.screenshot({ path: info.outputPath('paw-menu.png'), omitBackground: true })
            const boxes = await menu
                .getByRole('menuitem')
                .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()))
            for (const box of boxes) {
                const margin = (canvas.width - ringSize) / 2
                expect(Math.min(box.x, box.y, canvas.width - box.right, canvas.height - box.bottom)).toBeGreaterThan(
                    margin,
                )
                expect(box.width).toBeLessThan(81)
                expect(box.height).toBeGreaterThan(60)
                const radius = Math.hypot(
                    box.x + (box.width - canvas.width) / 2,
                    box.y + (box.height - canvas.height) / 2,
                )
                expect(Math.abs(radius - 92)).toBeLessThan(1)
            }
        }
        await paw.click()
        await expect(menu).toHaveCount(0)
        expect(page.viewportSize()).toEqual(canvas)
        expect(await cat.boundingBox()).toEqual(restingCat)
        expect(calls.at(-1)).toBe(action)
    }
    expect(calls).toEqual(petShortcuts.flatMap((action) => ['show_pet_menu', action]))
})

test('failed menu requests allow retry without hiding the cat', async ({ page }) => {
    const { cat, calls } = await openCat(page)
    await page.evaluate(() => {
        const bridge = Reflect.get(window, '__TAURI_INTERNALS__')
        const original = bridge.invoke
        const failures = new Set([true, false])
        bridge.invoke = async (name: string, args: { close?: boolean }) => {
            if (name === 'show_pet_menu' && failures.delete(!!args.close)) {
                Reflect.set(window, args.close ? 'failedClose' : 'failedOpen', true)
                throw Error('unavailable')
            }
            return original(name, args)
        }
    })
    await cat.click({ button: 'right' })
    await page.waitForFunction(() => Reflect.has(window, 'failedOpen'))
    await expect(cat).toHaveCSS('opacity', '1')
    await cat.click({ button: 'right' })
    await expect(cat).toHaveAttribute('aria-expanded', 'true')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => Reflect.has(window, 'failedClose'))
    await expect(page.getByRole('menu')).not.toHaveClass(/is-closing/)
    await expect(cat).toHaveCSS('opacity', '1')
    await page.keyboard.press('Escape')
    await expect(cat).toHaveAttribute('aria-expanded', 'false')
    expect(calls).toEqual(['show_pet_menu', 'dismiss'])
})

test('a failed shortcut only retries dismissal and leaves the cat usable', async ({ page }) => {
    const { cat, calls } = await openCat(page)
    await page.evaluate(() => {
        const bridge = Reflect.get(window, '__TAURI_INTERNALS__')
        const original = bridge.invoke
        bridge.invoke = async (name: string, args: { action?: string }) => {
            const result = await original(name, args)
            if (name === 'show_pet_menu' && args.action) throw Error('main window unavailable')
            return result
        }
    })
    await cat.press('Shift+F10')
    await page.getByRole('menuitem', { name: '快速记笔记' }).click()
    await expect(cat).toHaveAttribute('aria-expanded', 'false')
    await cat.click()
    await expect.poll(() => calls).toEqual(['show_pet_menu', 'note', 'dismiss', 'open_pet_main'])
})

test('the cat stays visible in place through every frame including a delayed native close', async ({ page }) => {
    const { cat, calls } = await openCat(page)
    await page.evaluate(() => {
        const bridge = Reflect.get(window, '__TAURI_INTERNALS__')
        const original = bridge.invoke
        bridge.invoke = async (name: string, args: { close?: boolean }) => {
            if (name !== 'show_pet_menu' || !args.close) return original(name, args)
            await original(name, args)
            return new Promise((resolve) => Reflect.set(window, 'finishClose', resolve))
        }
        const cat = document.querySelector('.pet')!
        const frames = new Set<string>()
        Reflect.set(window, 'catFrames', frames)
        function sample() {
            const { x, y, width, height } = cat.getBoundingClientRect()
            const { opacity, visibility } = getComputedStyle(cat)
            frames.add([innerWidth, innerHeight, x, y, width, height, opacity, visibility].join('/'))
            requestAnimationFrame(sample)
        }
        sample()
    })
    await cat.click({ button: 'right' })
    await expect(page.getByRole('menu')).toBeVisible()
    await cat.click()
    await page.waitForFunction(() => Reflect.has(window, 'finishClose'))
    await page.keyboard.press('Escape')
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    expect(
        await page
            .locator('.paw-art, .orbit')
            .evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).opacity)),
    ).toEqual(Array(7).fill('0'))
    await page.evaluate(() => Reflect.get(window, 'finishClose')())
    await expect(cat).toHaveAttribute('aria-expanded', 'false')
    await expect(cat).toBeFocused()
    expect(await page.evaluate(() => [...Reflect.get(window, 'catFrames')])).toEqual([
        '488/488/200/200/88/88/1/visible',
    ])
    expect(calls).toEqual(['show_pet_menu', 'dismiss'])
})

test('at all four corners the cat returns before native clipping', async ({ page }) => {
    const layout = { ...centered }
    const { cat } = await openCat(page, menuLabels, layout)
    await page.evaluate(() => {
        const bridge = Reflect.get(window, '__TAURI_INTERNALS__')
        const original = bridge.invoke
        const positions: number[][] = []
        Reflect.set(window, 'positions', positions)
        bridge.invoke = (name: string, args: { close?: boolean }) => {
            if (name === 'show_pet_menu' && args.close) {
                const { x, y } = document.querySelector('.pet')!.getBoundingClientRect()
                positions.push([x, y])
            }
            return original(name, args)
        }
    })
    for (const [x, y] of [
        [100, 100],
        [-100, 100],
        [100, -100],
        [-100, -100],
    ]) {
        Object.assign(layout, { x, y })
        await cat.click({ button: 'right' })
        await expect.poll(() => cat.boundingBox()).toEqual({ ...restingCat, x: 200 + x, y: 200 + y })
        expect(await page.getByRole('menu').boundingBox()).toEqual({
            x: 100 + x,
            y: 100 + y,
            width: ringSize,
            height: ringSize,
        })
        await cat.click({ button: 'right' })
        await expect(cat).toHaveAttribute('aria-expanded', 'false')
    }
    expect(await page.evaluate(() => Reflect.get(window, 'positions'))).toEqual(Array(4).fill([200, 200]))
})

test('tray reset cancels a closing animation without running a stale shortcut', async ({ page }) => {
    const { cat, calls } = await openCat(page)
    await cat.click({ button: 'right' })
    await page
        .getByRole('menuitem')
        .first()
        .evaluate((button: HTMLButtonElement) => {
            button.click()
            queueMicrotask(() => window.dispatchEvent(new Event('pet-reset')))
        })
    await expect(cat).toHaveAttribute('aria-expanded', 'false')
    await cat.click({ button: 'right' })
    await expect(page.getByRole('menu')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(cat).toHaveAttribute('aria-expanded', 'false')
    expect(calls).toEqual(['show_pet_menu', 'show_pet_menu', 'dismiss'])
})

test('the cat and paw menu follow saved colors across windows even while closed', async ({ page }) => {
    const { cat, calls } = await openCat(page)
    const other = await page.context().newPage()
    await other.goto('/pet.html')
    const color = () =>
        page
            .locator('#pet-coat stop')
            .first()
            .evaluate((stop) => getComputedStyle(stop).stopColor)
    const original = await color()
    await other.evaluate(() => localStorage.setItem('aye.settings.theme', 'bamboo'))
    await expect.poll(color).not.toBe(original)
    expect(calls).toEqual([])
    const bamboo = await color()
    await other.evaluate(() =>
        localStorage.setItem(
            'aye.settings.appearance',
            JSON.stringify({
                version: 1,
                colors: { bamboo: { accent: '#6A3123' } },
            }),
        ),
    )
    await expect.poll(color).not.toBe(bamboo)
    await other.evaluate(() => localStorage.setItem('aye.settings.theme', 'aurora'))
    await expect(page.locator('html')).toHaveAttribute('data-aye-mode', 'dark')
    await other.close()
    await cat.click({ button: 'right' })
    const eye = cat.locator('.eye-left > path').nth(1)
    await expect(page.locator('.orbit path').first()).toHaveCSS(
        'fill',
        await eye.evaluate((el) => getComputedStyle(el).fill),
    )
    await page.keyboard.press('Escape')
    await expect(cat).toBeFocused()
})

test('paws rotate in clockwise and retract in reverse before clipping', async ({ page }) => {
    const { cat, calls } = await openCat(page)
    const menu = page.getByRole('menu')
    await cat.click({ button: 'right' })
    const timing = () =>
        menu.locator('.paw-art').evaluateAll((nodes) =>
            nodes.map((node) => {
                const style = getComputedStyle(node)
                return parseFloat(style.transitionDelay)
            }),
        )
    await expect(menu.getByRole('menuitem')).toHaveCount(6)
    const enter = await timing()
    expect(enter[0]).toBe(0)
    expect(enter.every((delay, index) => !index || delay > enter[index - 1])).toBe(true)
    await menu.evaluate((el) =>
        Promise.allSettled(el.getAnimations({ subtree: true }).map((animation) => animation.finished)),
    )
    // Hold the outgoing transitions at their midpoint so timing does not depend on runner speed.
    await menu.evaluate((el) => {
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        queueMicrotask(() => {
            for (const animation of el.getAnimations({ subtree: true })) {
                animation.pause()
                animation.currentTime = 125
            }
        })
    })
    await expect(menu).toHaveClass(/is-closing/)
    const exit = await timing()
    expect(exit.at(-1)).toBe(0)
    expect(exit.every((delay, index) => !index || delay < exit[index - 1])).toBe(true)
    const first = menu.locator('.paw-art').first()
    const last = menu.locator('.paw-art').last()
    expect(await first.evaluate((el) => parseFloat(getComputedStyle(el).opacity))).toBeGreaterThan(
        await last.evaluate((el) => parseFloat(getComputedStyle(el).opacity)),
    )
    expect(await last.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).b)).toBeLessThan(0)
    expect(calls).toEqual(['show_pet_menu'])
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(menu).toHaveCount(0)
    await expect(cat).toBeFocused()
    expect(calls).toEqual(['show_pet_menu', 'dismiss'])
})

test('paw menu supports keyboard navigation, cancellation and reduced motion', async ({ page }, info) => {
    await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'aurora'))
    const { cat, calls } = await openCat(page, {
        title: 'Desktop cat',
        locale: 'en-US',
        actions: ['Quick note', 'Add task', 'Local search', 'Agent chat', 'One-time reminder', 'Pet settings'],
        captions: ['Note', 'Task', 'Search', 'Chat', 'Alarm', 'Setup'],
    })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await cat.press('Shift+F10')
    const menu = page.getByRole('menu', { name: 'Desktop cat' })
    const items = menu.getByRole('menuitem')
    await expect(items.first()).toBeFocused()
    await expect(items.first().locator('.paw-art')).toHaveCSS('transition-duration', '0s')
    await expect(page.locator('html')).toHaveAttribute('data-aye-mode', 'dark')
    await page.keyboard.press('ArrowLeft')
    await expect(items.last()).toBeFocused()
    await page.keyboard.press('Tab')
    await page.keyboard.press('ArrowDown')
    await expect(menu.getByRole('menuitem', { name: 'Add task' })).toBeFocused()
    await page.screenshot({ path: info.outputPath('paw-dark.png'), omitBackground: true })
    await page.keyboard.press('Enter')
    await expect(menu).toHaveCount(0)
    expect(calls).toEqual(['show_pet_menu', 'todo'])
    await cat.press('Shift+F10')
    await expect(items.first()).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(cat).toBeFocused()
    await expect(cat).toHaveAttribute('aria-expanded', 'false')
    await cat.click({ button: 'right' })
    await expect(menu).toBeVisible()
    await page.mouse.click(104, 104)
    await expect(menu).toHaveCount(0)
    await cat.click({ button: 'right' })
    await expect(menu).toBeVisible()
    await cat.click()
    await expect(cat).toBeFocused()
    await expect(menu).toHaveCount(0)
    await cat.click({ button: 'right' })
    await expect(menu).toBeVisible()
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await expect(menu).toHaveCount(0)
    expect(calls.filter((name) => name === 'dismiss')).toHaveLength(4)
    await cat.press('ContextMenu')
    await expect(menu).toBeVisible()
    await page.evaluate(() => window.dispatchEvent(new Event('pet-reset')))
    await expect(menu).toHaveCount(0)
    await cat.click()
    await expect.poll(() => calls.at(-1)).toBe('open_pet_main')
})

test('cat closes the paw menu and reads only bounded inline drop content', async ({ page }) => {
    const { cat, drops } = await openCat(page)
    await cat.click({ button: 'right' })
    await expect(page.getByRole('menu')).toBeVisible()
    await cat.evaluate(async (button) => {
        async function drop(file?: File) {
            const dataTransfer = new DataTransfer()
            if (file) dataTransfer.items.add(file)
            else dataTransfer.setData('text/plain', '只预览')
            const event = new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true })
            button.dispatchEvent(event)
            if (!event.defaultPrevented) throw Error('unexpected navigation')
        }
        await drop()
        await drop(new File(['# hello'], 'note.md'))
        await drop(new File(['bad'], 'app.exe'))
        await drop(new File(['a'.repeat(65537)], 'big.txt'))
        const original = File.prototype.arrayBuffer
        File.prototype.arrayBuffer = () => Promise.reject(new DOMException('Denied', 'NotReadableError'))
        await drop(new File(['denied'], 'denied.txt'))
        File.prototype.arrayBuffer = original
        const canvas = document.createElement('canvas')
        const png = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)))
        await drop(new File([png], 'cat.png', { type: 'image/png' }))
    })
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect.poll(() => drops.length).toBe(6)
    expect(drops).toEqual(
        expect.arrayContaining([
            { kind: 'plain', text: '只预览' },
            { kind: 'file', file: { kind: 'text', name: 'note.md', data: '# hello' } },
            {
                kind: 'file',
                file: { kind: 'image', name: 'cat.png', data: expect.stringMatching(/^data:image\/png;base64,/) },
            },
            ...['unsupported', 'limit', 'read'].map((reason) => ({ kind: 'error', reason })),
        ]),
    )
})

async function assistant(page: Page) {
    const calls: string[] = []
    await page.exposeFunction('petCall', (name: string) => calls.push(name))
    await page.addInitScript(() => {
        localStorage.setItem('aye.settings.desktopPet', 'true')
        const callbacks: unknown[] = []
        Object.assign(window, {
            isTauri: true,
            __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
            __TAURI_INTERNALS__: {
                metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
                transformCallback: (fn: unknown) => callbacks.push(fn) - 1,
                invoke: async (
                    name: string,
                    args: { event?: string; handler: number; labels: { actions: string[] } },
                ) => {
                    if (name === 'plugin:event|listen' && args.event === 'pet-action') {
                        Reflect.set(window, 'petListener', callbacks[args.handler])
                        return 1
                    }
                    if (name === 'plugin:event|listen' && args.event === 'pet-reminder-action') {
                        Reflect.set(window, 'noticeListener', callbacks[args.handler])
                        return 2
                    }
                    if (name === 'set_pet_reminder') Reflect.set(window, 'petNotice', Reflect.get(args, 'notice'))
                    if (name === 'show_reminder_notification') await Reflect.get(window, 'petCall')(name)
                    if (name === 'configure_pet') Reflect.set(window, 'petMenu', args.labels.actions)
                    if (name === 'open_agent_provider') {
                        const provider = {
                            id: 'service',
                            revision: 1,
                            credentialId: 'key',
                            name: '测试站',
                            baseUrl: 'https://models.example/v1',
                            model: 'test',
                            alias: 'test',
                        }
                        return {
                            editId: 'guest',
                            provider,
                            services: [
                                {
                                    ...provider,
                                    version: 1,
                                    enabled: true,
                                    keys: [{ id: 'key', alias: 'test', enabled: true }],
                                },
                            ],
                        }
                    }
                    if (name === 'list_agent_chats' || name === 'preview_agent_chats') return []
                    if (name === 'list_agent_projects') return { projects: [], services: [] }
                    if (name.includes('send') || name === 'test_agent_provider')
                        await Reflect.get(window, 'petCall')(name)
                    return false
                },
            },
        })
    })
    await page.goto('/')
    await page.waitForFunction(() => Reflect.has(window, 'petListener'))
    const send = (payload: PetAction) =>
        page.evaluate((payload) => Reflect.get(window, 'petListener')({ payload }), payload)
    return { send, calls }
}

test(
    'enabled pet replaces the Windows toast, rejects stale actions and times out at 30 seconds',
    { tag: '@reminders' },
    async ({ page }) => {
        await page.clock.install({ time: new Date(2027, 4, 1, 12) })
        const { send, calls } = await assistant(page)
        await send('reminder')
        const form = page.getByRole('dialog', { name: '新增闹钟' })
        await form.getByLabel('名称', { exact: true }).fill('买牛奶')
        await form.getByRole('button', { name: '保存', exact: true }).click()
        await expect(form).toBeHidden()
        await page.evaluate(() => {
            document.hasFocus = () => false
        })
        await page.clock.fastForward(901_000)
        const notice = () => page.evaluate(() => Reflect.get(window, 'petNotice') as PetNotice | null)
        await expect.poll(notice).toMatchObject({ title: '买牛奶', later: '5 分钟后提醒' })
        const first = (await notice())!
        const snooze = () =>
            page.evaluate(
                (token) => Reflect.get(window, 'noticeListener')({ payload: { token, action: 'later' } }),
                first.token,
            )
        await snooze()
        await expect.poll(notice).toBeNull()
        await page.clock.fastForward(301_000)
        await expect.poll(notice).toMatchObject({ title: '买牛奶' })
        const second = (await notice())!
        expect(second.token).not.toEqual(first.token)
        const menu = (action: 'pause' | 'resume') =>
            page.evaluate((payload) => Reflect.get(window, 'noticeListener')({ payload }), {
                token: second.token,
                action,
            })
        await page.clock.fastForward(10_000)
        await menu('pause')
        await page.clock.fastForward(45_000)
        expect((await notice())?.token).toEqual(second.token)
        await menu('resume')
        await snooze()
        await page.clock.fastForward(17_000)
        expect(await notice()).not.toBeNull()
        await page.clock.fastForward(4_000)
        await expect.poll(notice).toBeNull()
        await expect(page.locator('.workspace-alarm-notice .message-item')).toHaveCount(0)
        expect(calls).not.toContain('show_reminder_notification')
    },
)

test('six shortcuts open the existing tools with keyboard focus and a one-time alarm', async ({ page }) => {
    await page.setViewportSize(compactViewport)
    const { send } = await assistant(page)
    expect(await page.evaluate(() => Reflect.get(window, 'petMenu'))).toEqual([
        '快速记笔记',
        '添加待办',
        '本地搜索',
        'Agent 对话',
        '临时提醒',
        '桌宠设置',
    ])
    await send('settings')
    const toggle = page.getByRole('switch', { name: '桌面黑猫' })
    await expect(toggle).toBeFocused()
    await send('note')
    await expect(page.getByRole('textbox', { name: 'Markdown 正文' })).toBeFocused()
    await page.keyboard.insertText('还在编辑')
    await send({ kind: 'plain', text: '另一个请求' })
    await expect(page.getByRole('textbox', { name: 'Markdown 正文' })).toHaveValue('还在编辑')
    await page.keyboard.press('Escape')
    await expect(toggle).toBeFocused()
    await send('search')
    await expect(page.getByPlaceholder('搜索本机的待办、笔记标题和书签…')).toBeFocused()
    await send('todo')
    const task = page.getByRole('textbox', { name: '任务标题' })
    await expect(task).toBeFocused()
    await task.fill('原草稿')
    await page.keyboard.press('Escape')
    await send({ kind: 'plain', text: '新增待办' })
    await page.getByRole('dialog').getByRole('button', { name: '添加待办' }).click()
    await expect(task).toHaveValue('新增待办')
    await page.keyboard.press('Escape')
    await send('todo')
    await expect(task).toHaveValue('原草稿')
    await page.keyboard.press('Escape')
    await send('reminder')
    await expect(page.getByRole('radio', { name: '仅一次' })).toBeChecked()
    await page.keyboard.press('Escape')
    await send('chat')
    await expect(page.locator('.agent-chat textarea')).toBeEditable()
})

test('preview cancels without navigation and only saves a note on confirmation', async ({ page }, info) => {
    await page.setViewportSize(minimumViewport)
    await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'carbon'))
    const { send } = await assistant(page)
    await send('search')
    const search = page.getByPlaceholder('搜索本机的待办、笔记标题和书签…')
    await expect(search).toBeFocused()
    const file = { kind: 'text', name: '周会.md', data: '# 会议记录\n<em>纯文本预览</em>' } as const
    await send({ kind: 'file', file })
    const dialog = page.getByRole('dialog')
    await expect(dialog.locator('pre')).toContainText('<em>纯文本预览</em>')
    await expect(dialog.locator('em')).toHaveCount(0)
    await page.screenshot({ path: info.outputPath('preview-dark.png') })
    await page.keyboard.press('Escape')
    await expect(search).toBeFocused()
    await search.fill('周会.md')
    await expect(page.getByRole('option').filter({ hasText: file.name })).toHaveCount(0)
    await send({ kind: 'file', file })
    await dialog.getByRole('button', { name: '快速记笔记' }).click()
    await expect(dialog.getByRole('textbox', { name: 'Markdown 正文' })).toHaveValue(file.data)
    await dialog.getByRole('button', { name: '保存' }).click()
    await expect(dialog).toHaveCount(0)
    await send('search')
    await expect(search).toBeFocused()
    await search.fill('周会.md')
    await expect(page.getByRole('option').filter({ hasText: file.name })).toHaveCount(1)
})

test('drop preview only offers actions that fit the text', async ({ page }) => {
    const { send, calls } = await assistant(page)
    const dialog = page.getByRole('dialog')
    for (const [text, todo, draft] of [
        ['  ' + '字'.repeat(80) + '  ', true, true],
        ['字'.repeat(81), false, true],
        ['第一行\n第二行', false, true],
        ['a'.repeat(16000), false, true],
        ['a'.repeat(16001), false, false],
    ] as const) {
        await send({ kind: 'plain', text })
        await expect(dialog).toBeVisible()
        await expect(dialog.getByRole('button', { name: '添加待办' })).toHaveCount(todo ? 1 : 0)
        await expect(dialog.getByRole('button', { name: '放入 Agent 草稿' })).toHaveCount(draft ? 1 : 0)
        await expect(dialog.getByRole('button', { name: '快速记笔记' })).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(dialog).toHaveCount(0)
    }
    expect(calls).toEqual([])
})

test('Agent receives only confirmed drafts and never sends on drop', async ({ page }, info) => {
    const { send, calls } = await assistant(page)
    const dialog = page.getByRole('dialog')
    await send({ kind: 'error', reason: 'read' })
    await expect(dialog.getByRole('alert')).toContainText('读取权限')
    await page.keyboard.press('Escape')
    await send('chat')
    const editor = page.locator('.agent-chat textarea')
    await editor.fill('原草稿')
    await send({ kind: 'plain', text: '补充一段' })
    await expect(editor).toHaveValue('原草稿')
    await page.screenshot({ path: info.outputPath('preview-light.png') })
    await dialog.getByRole('button', { name: '放入 Agent 草稿' }).click()
    await expect(editor).toHaveValue('原草稿\n补充一段')
    const data = await page.evaluate(() => document.createElement('canvas').toDataURL())
    await send({ kind: 'file', file: { name: '截图.png', kind: 'image', data } })
    await expect(dialog.getByRole('img', { name: '截图.png' })).toBeVisible()
    await page.evaluate(() =>
        Object.defineProperty(navigator, 'clipboard', {
            value: {
                write: async () => {
                    throw new DOMException('Denied', 'NotAllowedError')
                },
            },
        }),
    )
    await dialog.getByRole('button', { name: '复制图片' }).click()
    await expect(dialog.getByRole('alert')).toContainText('剪贴板权限')
    await dialog.getByRole('button', { name: '放入 Agent 草稿' }).click()
    await expect(page.locator('.agent-chat .file')).toContainText('截图.png')
    await expect(editor).toHaveValue('原草稿\n补充一段')
    expect(calls).toEqual([])
})

test('copying a preview requires an explicit click and only writes a PNG', async ({ page }) => {
    const { send, calls } = await assistant(page)
    const data = await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', {
            value: {
                write: async (items: ClipboardItem[]) => Reflect.get(window, 'petCall')(items[0].types.join(',')),
            },
        })
        return document.createElement('canvas').toDataURL('image/jpeg')
    })
    await send({ kind: 'file', file: { name: 'cat.jpg', kind: 'image', data } })
    await expect(page.getByRole('img', { name: 'cat.jpg' })).toBeVisible()
    expect(calls).toEqual([])
    await page.getByRole('button', { name: '复制图片' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(calls).toEqual(['image/png'])
})
