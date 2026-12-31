import { expect, test, type Page } from '@playwright/test'
import { rail, useDesktopShell } from './fixtures/workbench'
import {
    petShortcuts,
    type PetAction,
    type PetGaze,
    type PetNotice,
    type PetNoticeResponse,
    type PetDrop,
    type PetMenuLabels,
    type PetShortcut,
} from '../../app/src/contracts/pet'
import { compactViewport, minimumViewport } from './fixtures/desktop-viewport'
import { PetBehavior } from '../../app/src/features/settings/pet-behavior'
import { createBreakClock } from '../../app/src/app/pet/reactions'
import { usePetLinks } from '../../app/src/app/pet-links'
import { effectScope, nextTick, ref } from 'vue'
import type { WorkStatus } from '../../app/src/contracts/agent-projects'

const ringSize = 300
const canvas = { width: 488, height: 488 }
const restingCat = { x: 188, y: 188, width: 112, height: 112 }
const centered = { x: 0, y: 0, size: ringSize }

async function settings(page: Page) {
    await page.goto('/')
    await rail(page).getByRole('button', { name: '设置', exact: true }).click()
    if (page.viewportSize()?.width === minimumViewport.width) {
        await rail(page).getByRole('button', { name: '通用', exact: true }).click()
    }
    await expect(page.getByRole('region', { name: '外观主题' })).toBeVisible()
    return page.getByRole('switch', { name: '桌面宠物' })
}

test('the web workbench does not offer a native pet', async ({ page }) => {
    await expect(await settings(page)).toHaveCount(0)
})

test('desktop pet restores the preference and rolls back failed changes', async ({ page }) => {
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
    await expect(page.getByText('未能更新桌面宠物，请重试。')).toBeVisible()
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

test('one pet switch enables external keys on startup and ignores retired preferences', async ({ page }, info) => {
    await useDesktopShell(page)
    await page.setViewportSize(minimumViewport)
    const calls: boolean[][] = []
    await page.exposeFunction('recordExternal', (enabled: boolean, keys: boolean) => calls.push([enabled, keys]))
    await page.addInitScript(() => {
        localStorage.setItem('aye.settings.petExternalKeys', 'false')
        const host = window as unknown as {
            __TAURI_INTERNALS__: {
                invoke: (name: string, args: { enabled: boolean; externalKeys: boolean }) => Promise<unknown>
            }
            recordExternal: (enabled: boolean, keys: boolean) => Promise<number>
        }
        const invoke = host.__TAURI_INTERNALS__.invoke
        host.__TAURI_INTERNALS__.invoke = async (name, args) => {
            if (name !== 'configure_pet') return invoke(name, args)
            await host.recordExternal(args.enabled, args.externalKeys)
        }
    })
    const toggle = await settings(page)
    const card = page.getByRole('region', { name: '桌面宠物' })
    await expect(card.getByRole('switch')).toHaveCount(1)
    const height = await card.evaluate((el) => el.clientHeight)
    await toggle.press('Space')
    await expect(toggle).toHaveAttribute('aria-disabled', 'false')
    await expect(toggle).toBeChecked()
    await expect(card.getByRole('switch')).toHaveCount(1)
    expect(await card.evaluate((el) => el.clientHeight)).toBe(height)
    await page.locator('.general-cards').screenshot({ path: info.outputPath('pet-controls-narrow.png') })
    await page.setViewportSize({ width: 1440, height: 900 })
    await settings(page)
    await expect(toggle).toBeChecked()
    await expect(toggle).toHaveAttribute('aria-disabled', 'false')
    await page.locator('[data-aye-swatch="carbon"]').click()
    await page.locator('.general-cards').screenshot({ path: info.outputPath('pet-controls-wide.png') })
    await toggle.press('Space')
    await expect(toggle).toHaveAttribute('aria-disabled', 'false')
    await expect(toggle).not.toBeChecked()
    await expect
        .poll(() => calls)
        .toEqual([
            [true, true],
            [true, true],
            [false, false],
        ])
})

test('the 112px cat keeps a clear outline and legible whiskers while breathing', async ({ page }) => {
    await page.clock.install({ time: 0 })
    await page.clock.pauseAt(12000)
    await page.setViewportSize(canvas)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto('/pet.html')
    await expect(page.locator('.pet svg')).toHaveCSS('filter', 'none')
    await expect(page.locator('.outline')).toHaveCount(3)
    for (const outline of await page.locator('.outline').all()) await expect(outline).toBeVisible()
    const measure = () =>
        page.locator('.whiskers').evaluate((path: SVGPathElement) => {
            const matrix = path.getScreenCTM()!
            const stroke = parseFloat(getComputedStyle(path).strokeWidth)
            return { height: path.getBoundingClientRect().height, stroke: stroke * matrix.d }
        })
    const rest = await measure()
    // 静置时两次绘制之间保持同一姿势，避免随显示器刷新率反复重绘。
    expect(
        await page.evaluate(() => document.getAnimations().some((a) => a.effect?.getTiming().iterations === Infinity)),
    ).toBe(false)
    await page.clock.runFor(50)
    expect(await measure()).toEqual(rest)
    await page.clock.runFor(1950)
    const inhale = await measure()
    expect(rest.stroke).toBeGreaterThanOrEqual(0.5)
    expect(inhale.height).toBeGreaterThan(rest.height)
    await page.clock.runFor(1750)
    await expect(page.locator('.eyes')).toHaveCSS('animation-name', 'blink')
    await expect(page.locator('.eyes')).toHaveCSS('animation-iteration-count', '1')
    await page.clock.runFor(250)
    expect(await measure()).toEqual(rest)
    await expect(page.locator('.eyes')).toHaveCSS('animation-name', 'none')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(page.locator('.cat')).toHaveCSS('transform', 'none')
    await page.clock.runFor(5200)
    await expect(page.locator('.cat')).not.toHaveAttribute('style', /--breath/)
    await expect(page.locator('.eyes')).not.toHaveAttribute('data-blink')
})

test('the idle pose follows desktop samples, pauses while hidden and restarts without a queued blink', async ({
    page,
}) => {
    await page.clock.install({ time: 0 })
    await page.clock.pauseAt(12000)
    const { cat, setGaze } = await openCat(page)
    const torso = cat.locator('.cat')
    const eyes = cat.locator('.eyes')
    const hide = (hidden: boolean) =>
        page.evaluate((value) => {
            Object.defineProperty(document, 'hidden', { configurable: true, value })
            document.dispatchEvent(new Event('visibilitychange'))
        }, hidden)

    setGaze([-3, 1, true, 0, 'rest'])
    await page.clock.fastForward(3000)
    await expect(cat).toHaveAttribute('data-mood', 'sleeping')
    await expect(torso).toHaveCSS('--breath', '1')
    await page.clock.fastForward(750)
    await expect(torso).toHaveCSS('--breath', '0.75')
    await expect(eyes).not.toHaveAttribute('data-blink')
    await hide(true)
    await page.clock.fastForward(5200)
    await expect(torso).not.toHaveAttribute('style', /--breath/)
    setGaze([-3, 1, false, 0, 'rest'])
    await hide(false)
    await expect(cat).toHaveAttribute('data-mood', 'waking')
    await expect(torso).toHaveAttribute('style', /--breath/)
    await page.clock.fastForward(700)
    await expect(cat).toHaveAttribute('data-mood', 'awake')
    await expect(eyes).not.toHaveAttribute('data-blink')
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
    title: '桌面宠物',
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
                return notice ? [notice, { x: 208, y: 300, width: 236, below: true }] : null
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
    let gaze: PetGaze = [-3, 1, false, 0, 'rest']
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
        setGaze(value: PetGaze) {
            gaze = value
        },
    }
}

test('break clock defers for a busy cat and resets on idle, sleep and disabled reminders', () => {
    const due = createBreakClock()
    const interval = 50 * 60 * 1000
    for (let t = 0; t <= interval; t += 5000) expect(due(t, true, true)).toBe(false)
    expect(due(interval + 1, true, false)).toBe(true)
    expect(due(interval + 2, true, false)).toBe(false)
    expect(due(2 * interval, true, false)).toBe(false)
    for (let t = 2 * interval; t < 3 * interval; t += 5000) expect(due(t, true, false)).toBe(false)
    expect(due(3 * interval, false, false)).toBe(false)
    expect(due(3 * interval + 1, true, false)).toBe(false)
})

test('only fresh local actions animate, approvals are scoped and project completion is deduplicated', async () => {
    const scope = effectScope()
    const events: unknown[] = []
    const listener = new BroadcastChannel('aye.pet.reactions')
    listener.onmessage = ({ data }) => events.push(data)
    const session = ref('first')
    const completed = ref<{ id: string }>()
    const recorded = ref<{ id: string }>()
    const active = ref(true)
    const remindersOn = ref(true)
    const row = { id: 'secret', projectId: 'project', status: 'awaitingEdit' as WorkStatus }
    const sessions = ref([row])
    const tasks = ref<(typeof row)[]>([])
    const opened: string[] = []
    const chat = { state: { running: new Map(), replies: 0 } }
    try {
        const state = scope.run(() =>
            usePetLinks({
                scope: session,
                active,
                completed,
                recorded,
                remindersOn,
                chat,
                assistant: chat,
                projects: { sessions, selectedId: ref('') },
                team: { tasks },
                openItem: () => {},
                openChat: () => {},
                openProject: (id: string) => opened.push(id),
            }),
        )!
        await expect.poll(() => events.at(-1)).toMatchObject({ mode: 'waiting' })
        state.approval.value?.open()
        expect(opened).toEqual(['secret'])
        sessions.value = [{ ...row, status: 'editing' }]
        await expect.poll(() => events.at(-1)).toMatchObject({ mode: 'working' })
        expect(state.approval.value).toBeUndefined()
        tasks.value = [{ ...row, status: 'completed' }]
        await nextTick()
        sessions.value = tasks.value
        await nextTick()
        completed.value = { id: 'secret' }
        await nextTick()
        recorded.value = { id: 'secret' }
        await expect.poll(() => events.at(-1)).toMatchObject({ reaction: 'heart' })
        expect(events.filter((e) => e && Reflect.get(e as object, 'reaction'))).toEqual([
            { mode: 'idle', rest: true, reaction: 'wave' },
            { mode: 'idle', rest: true, reaction: 'smile' },
            { mode: 'idle', rest: true, reaction: 'heart' },
        ])
        expect(JSON.stringify(events)).not.toContain('secret')
        session.value = 'second'
        await expect.poll(() => events.slice(-2)).toEqual([null, expect.objectContaining({ mode: 'idle' })])
        remindersOn.value = false
        await expect.poll(() => events.at(-1)).toMatchObject({ mode: 'idle', rest: false })
        active.value = false
        await expect.poll(() => events.at(-1)).toBeNull()
        sessions.value = [row]
        tasks.value = []
        expect(state.approval.value).toBeUndefined()
    } finally {
        scope.stop()
        listener.close()
    }
})

test('the cat receives Agent and habit reactions and opens a task without completing it', async ({ page }, info) => {
    const { cat, calls } = await openCat(page, menuLabels, centered, {
        kind: 'task',
        title: '整理读书笔记',
        time: '18:00',
        later: '稍后提醒',
        complete: '完成',
        close: '关闭',
        token: 'task',
    })
    await expect(cat).toHaveAttribute('data-notice', 'task')
    await expect(cat.locator('.salute')).toHaveCSS('display', 'inline')
    await page.screenshot({ path: info.outputPath('pet-task.png') })
    await page.getByRole('button', { name: '整理读书笔记' }).click()
    await expect.poll(() => calls).toContain('open_pet_main')
    expect(calls).toContain('open')
    expect(calls).not.toContain('complete')
    const send = (data: unknown) =>
        page.evaluate((data) => {
            const channel = new BroadcastChannel('aye.pet.reactions')
            channel.postMessage(data)
            channel.close()
        }, data)
    await send({ mode: 'working' })
    await expect(cat.locator('.spectacles')).toBeVisible()
    await cat.screenshot({ path: info.outputPath('pet-working.png') })
    await send({ mode: 'waiting' })
    await expect(cat.locator('.attention')).toBeVisible()
    await cat.screenshot({ path: info.outputPath('pet-waiting.png') })
    await send({ mode: 'idle', reaction: 'heart' })
    await expect(cat.locator('.love')).toHaveCSS('display', 'inline')
    await expect(cat.locator('.lids')).toHaveCSS('opacity', '1')
    await cat.screenshot({ path: info.outputPath('pet-heart.png') })
    await send(null)
    await expect(cat).not.toHaveAttribute('data-reaction', 'heart')
    await expect(cat.locator('.spectacles')).toBeHidden()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await send({ mode: 'working', reaction: 'wave' })
    await expect(cat.locator('.spectacles')).toBeVisible()
    await expect(cat.locator('.salute')).toBeHidden()
})

test('the mouse follows movement and the paws react to button holds and stationary input', async ({ page }, info) => {
    const { cat, setGaze, calls } = await openCat(page)
    const hand = cat.locator('.mouse-hand')
    const paw = cat.locator('.typing-paw')
    await expect(cat.locator('.keyboard')).toBeVisible()
    await expect(hand).toBeVisible()
    const initial = await hand.boundingBox()
    await cat.evaluate((element) => {
        element.addEventListener('animationstart', (event) => {
            if ((event as AnimationEvent).animationName === 'type-key') element.setAttribute('data-tested-tap', 'yes')
        })
    })
    setGaze([6, -3, false, 0, 'left'])
    await expect(cat).toHaveAttribute('data-button', 'left')
    await expect.poll(async () => (await hand.boundingBox())!.x).toBeGreaterThan(initial!.x + 2)
    await expect(cat.locator('.mouse-left')).not.toHaveCSS('transform', 'none')
    setGaze([6, -3, false, 0, 'right'])
    await expect(cat).toHaveAttribute('data-button', 'right')
    await expect(cat.locator('.mouse-right')).not.toHaveCSS('transform', 'none')
    setGaze([6, -3, false, 0, 'rest'])
    await expect(cat).not.toHaveAttribute('data-button')
    await expect(cat).not.toHaveAttribute('data-tested-tap')
    const key = cat.locator('[data-code="KeyA"]')
    const normal = await key.evaluate((node) => getComputedStyle(node).fill)
    setGaze([6, -3, false, 0, 'input'])
    await expect(cat).toHaveAttribute('data-tested-tap', 'yes')
    await expect(paw).toHaveCSS('animation-name', 'type-key')
    await expect(key).not.toHaveCSS('fill', normal)
    await expect(cat).not.toHaveAttribute('data-key')
    await expect(cat).not.toHaveAttribute('data-highlight')
    setGaze([6, -3, false, 0, 'rest'])
    await expect(cat).not.toHaveAttribute('data-tap')
    await expect(key).toHaveCSS('fill', normal)
    await cat.screenshot({ path: info.outputPath('cat-keyboard.png') })
    setGaze([6, -3, false, 0, 'both'])
    await expect(cat).toHaveAttribute('data-button', 'both')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(cat).not.toHaveAttribute('data-button')
    await expect(hand).toHaveCSS('transform', 'none')
    expect(await cat.boundingBox()).toEqual(restingCat)
    expect(calls).toEqual([])
})

test('external control feedback wakes the cat, lights the matching key and yields to menus', async ({ page }, info) => {
    const { cat, setGaze } = await openCat(page)
    const label = cat.locator('.key-pop text')
    setGaze([1, 2, true, 0, 'rest'])
    await expect(cat).toHaveAttribute('data-mood', 'sleeping')
    setGaze([1, 2, false, 0, { control: 'ArrowLeft' }])
    await expect(label).toHaveText('←')
    await expect(cat).toHaveAttribute('data-mood', 'awake')
    await expect(cat).toHaveAttribute('data-key', 'ArrowLeft')
    await expect(cat.locator('.key-light')).toHaveCSS('opacity', '1')
    await cat.screenshot({ path: info.outputPath('external-control.png') })
    for (const [control, text] of [
        ['AltLeft', 'LAlt'],
        ['AltRight', 'RAlt'],
        ['ShiftLeft', 'L⇧'],
        ['ShiftRight', 'R⇧'],
        ['CapsLock', 'Caps'],
    ] as const) {
        setGaze([1, 2, false, 0, { control }])
        await expect(label).toHaveText(text)
        await expect(cat).toHaveAttribute('data-key', control)
        await expect(cat.locator('.key-light')).toHaveCSS('opacity', '1')
    }
    for (const control of ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12'] as const) {
        setGaze([1, 2, false, 0, { control }])
        await expect(label).toHaveText(control)
        await expect(cat).not.toHaveAttribute('data-highlight')
    }
    setGaze([1, 2, false, 0, { control: 'Space' }])
    await expect(label).toHaveText('Space')
    setGaze([1, 2, false, 0, 'rest'])
    await expect(label).toBeEmpty()
    await cat.click({ button: 'right' })
    await expect(cat).toHaveAttribute('aria-expanded', 'true')
    setGaze([1, 2, false, 0, { control: 'Backspace' }])
    await expect(page.getByRole('menu')).toBeVisible()
    await expect(label).toBeEmpty()
})

test('external editing lights individual keys, clears on focus changes and follows reduced motion', async ({
    page,
}) => {
    const { cat, setGaze } = await openCat(page)
    const label = cat.locator('.key-pop text')
    setGaze([0, 0, true, 0, 'rest'])
    await expect(cat).toHaveAttribute('data-mood', 'sleeping')
    for (const [control, text] of [
        ['KeyA', 'A'],
        ['KeyB', 'B'],
        ['Digit5', '5'],
        ['Comma', ','],
    ] as const) {
        setGaze([0, 0, false, 0, { control }])
        await expect(label).toHaveText(text)
        await expect(cat).toHaveAttribute('data-key', control)
        await expect(cat.locator('.key-light')).toHaveCSS('opacity', '1')
    }
    setGaze([0, 0, false, 0, 'clear'])
    await expect(label).toBeEmpty({ timeout: 650 })
    await expect(cat).not.toHaveAttribute('data-highlight')
    setGaze([0, 0, false, 0, { control: 'KeyB' }])
    await expect(label).toHaveText('B')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(label).toBeEmpty()
})

test('resuming motion discards an outstanding external key and resets the native sampler', async ({ page }) => {
    const { cat } = await openCat(page)
    await page.evaluate(() => {
        const bridge = Reflect.get(window, '__TAURI_INTERNALS__')
        const original = bridge.invoke
        const el = document.querySelector('.pet')!
        bridge.invoke = (name: string, args: { restart?: boolean }) => {
            if (name !== 'pet_gaze') return original(name, args)
            if (el.hasAttribute('data-waiting')) {
                el.setAttribute('data-restarted', String(args.restart))
                bridge.invoke = original
                return original(name, args)
            }
            el.setAttribute('data-waiting', '')
            return new Promise((resolve) => {
                window.addEventListener('release-sample', () => resolve([0, 0, false, 0, { control: 'KeyA' }]), {
                    once: true,
                })
            })
        }
    })
    await expect(cat).toHaveAttribute('data-waiting', '')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(cat).toHaveAttribute('data-mood', 'awake')
    await page.waitForFunction(() => !document.querySelector<HTMLElement>('.pet')!.style.getPropertyValue('--mouse-x'))
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.evaluate(async () => {
        await new Promise(requestAnimationFrame)
        await new Promise(requestAnimationFrame)
        window.dispatchEvent(new Event('release-sample'))
    })
    await expect(cat).toHaveAttribute('data-restarted', 'true')
    await expect(cat).not.toHaveAttribute('data-key')
    await expect(cat.locator('.key-pop text')).toBeEmpty()
})

test('the compact keyboard faces the cat with arrows beside the space bar and mouse on the left', async ({
    page,
}, info) => {
    const { cat } = await openCat(page)
    const bed = cat.locator('.key-bed rect')
    await expect(bed).toHaveCount(62)
    const keys = await bed.evaluateAll((nodes) =>
        Object.fromEntries(
            nodes.map((node) => {
                const { x, y, width } = node.getBoundingClientRect()
                return [node.getAttribute('data-code')!, { x, y, width }]
            }),
        ),
    )
    expect(Object.keys(keys)).toHaveLength(62)
    expect(new Set(Object.values(keys).map((key) => key.y)).size).toBe(5)
    const key = (code: string) => keys[code]!
    expect(key('Space').y).toBeLessThan(key('KeyZ').y)
    expect(key('Space').width).toBeGreaterThan(6 * key('KeyA').width)
    expect(key('Escape').y).toBeGreaterThan(key('KeyQ').y)
    expect(key('KeyQ').x).toBeGreaterThan(key('KeyP').x)
    expect(key('ArrowLeft').x).toBeGreaterThan(key('ArrowRight').x)
    for (const arrow of ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown']) {
        expect(key(arrow).y).toBe(key('Space').y)
        expect(key(arrow).x).toBeLessThan(key('Space').x)
    }
    const mouse = (await cat.locator('.mouse-left').boundingBox())!
    expect(mouse.x).toBeLessThan(key('ArrowRight').x)
    expect(mouse.x).toBeGreaterThan((await cat.locator('.mouse-right').boundingBox())!.x)
    await cat.screenshot({ path: info.outputPath('compact.png') })
})

test('pet key labels follow the active chat and unencrypted note editor', async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const { send } = await assistant(page)
    const pet = await context.newPage()
    const { cat, setGaze } = await openCat(pet)
    const label = cat.locator('.key-pop text')
    await send('chat')
    await page.locator('.agent-chat textarea').press('j')
    await expect(label).toHaveText('J')
    await page.getByRole('button', { name: '工作台', exact: true }).click()
    await page.getByRole('button', { name: '笔记文档', exact: true }).click()
    const library = page.getByRole('region', { name: '笔记目录', exact: true }).filter({ visible: true })
    await expect(page.getByRole('region', { name: '笔记工作区', exact: true })).toBeVisible()
    if (!(await library.count())) await page.getByRole('button', { name: '展开目录', exact: true }).click()
    await library
        .locator('.library-heading')
        .getByRole('button', { name: /中新增$/ })
        .click()
    await page.getByRole('menuitem', { name: '新增文档' }).click()
    await library.getByRole('textbox', { name: '名称', exact: true }).press('Enter')
    const editor = page.locator('[contenteditable][aria-label="Markdown 正文"]')
    await expect(editor).toBeFocused()
    setGaze([-3, 1, false, 1, 'rest'])
    await expect(cat).toHaveAttribute('data-dock', '1')
    await editor.press('a')
    await expect(label).toHaveText('A')
    await expect(cat.locator('svg').first()).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)')
    await pet.close()
})

test('the pet magnifies the last Aye key, hides private input and moves between keycaps', async ({
    page,
    context,
}, info) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await assistant(page)
    const pet = await context.newPage()
    await pet.clock.install({ time: 0 })
    await pet.clock.pauseAt(10000)
    const { cat, setGaze } = await openCat(pet)
    const label = cat.locator('.key-pop text')
    const light = cat.locator('.key-light')
    const button = rail(page).getByRole('button', { name: '工作台', exact: true })
    const paw = cat.locator('.typing-paw')
    await paw.evaluate((element) => {
        let taps = 0
        element.addEventListener('animationstart', () => element.setAttribute('data-taps', String(++taps)))
    })
    await button.press('a')
    await expect(label).toHaveText('A')
    await expect(paw).toHaveAttribute('data-taps', '1')
    const first = await light.getAttribute('transform')
    // Let the first stroke end while its keycap is still on screen.
    await paw.evaluate(async (element) => {
        await Promise.all(element.getAnimations().map((animation) => animation.finished))
    })
    await expect(label).toHaveText('A')
    await button.press('k')
    await expect(label).toHaveText('K')
    await expect(paw).toHaveAttribute('data-taps', '2')
    await expect(light).not.toHaveAttribute('transform', first!)
    await expect(cat.locator('.key-pop')).toHaveCSS('opacity', '1')
    await pet.screenshot({ path: info.outputPath('pet-keycap.png') })
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await expect(label).toBeEmpty()
    await button.press('k')
    await expect(label).toHaveText('K')
    await pet.clock.runFor(800)
    await expect(label).toBeEmpty()
    await button.press('ArrowLeft')
    await expect(label).toHaveText('←')
    await pet.clock.runFor(800)
    await expect(label).toBeEmpty()
    await button.press('F8')
    await expect(label).toHaveText('F8')
    await expect(cat).not.toHaveAttribute('data-highlight')
    const search = page.getByRole('searchbox').first()
    for (const [key, code, name] of [
        ['x', 'KeyX', 'X'],
        ['Shift+g', 'KeyG', 'G'],
        ['AltLeft', 'AltLeft', 'LAlt'],
        ['AltRight', 'AltRight', 'RAlt'],
        ['ShiftLeft', 'ShiftLeft', 'L⇧'],
        ['ShiftRight', 'ShiftRight', 'R⇧'],
        ['CapsLock', 'CapsLock', 'Caps'],
        ['5', 'Digit5', '5'],
        [';', 'Semicolon', ';'],
        ['Space', 'Space', 'Space'],
        ['Backspace', 'Backspace', '⌫'],
    ] as const) {
        await search.press(key)
        await expect(cat).toHaveAttribute('data-key', code)
        await expect(label).toHaveText(name)
        const active = (await cat.locator('.tap-key').boundingBox())!
        const expected = (await cat.locator(`[data-code="${code}"]`).boundingBox())!
        expect(active.x + active.width / 2).toBeCloseTo(expected.x + expected.width / 2, 1)
        await expect(cat.locator('.tap-key')).toHaveAttribute(
            'width',
            (await cat.locator(`[data-code="${code}"]`).getAttribute('width'))!,
        )
    }
    await page.evaluate(() => {
        const password = document.createElement('input')
        password.type = 'password'
        document.body.append(password)
        password.focus()
    })
    await expect(label).toBeEmpty()
    await pet.evaluate(() => {
        const el = document.querySelector('.key-pop text')!
        new MutationObserver(() => el.setAttribute('data-leaked', 'true')).observe(el, { childList: true })
    })
    await page.keyboard.press('x')
    await page.keyboard.press('5')
    setGaze([-3, 1, false, 0, 'input'])
    await pet.clock.resume()
    await expect(cat).toHaveAttribute('data-tap', '')
    await expect(light).toHaveCSS('opacity', '0')
    await expect(cat).not.toHaveAttribute('data-key')
    await expect(label).toBeEmpty()
    await expect(label).not.toHaveAttribute('data-leaked')
    await rail(page).getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('switch', { name: '桌面宠物', exact: true }).press('AltLeft')
    await expect(label).toHaveText('LAlt')
    await expect(cat).toHaveAttribute('data-key', 'AltLeft')
    await pet.close()
})

test('Windows keys without a scan code wake the cat, including the final keyup from an IME', async ({
    page,
    context,
}) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await assistant(page)
    const pet = await context.newPage()
    const { cat, setGaze } = await openCat(pet)
    const label = cat.locator('.key-pop text')
    const search = page.getByRole('searchbox').first()
    await search.focus()
    const session = await context.newCDPSession(page)
    const send = (type: 'rawKeyDown' | 'keyUp', key: string, windowsVirtualKeyCode: number, isKeypad = false) =>
        session.send('Input.dispatchKeyEvent', { type, key, code: '', windowsVirtualKeyCode, isKeypad })

    setGaze([0, 0, true, 0, 'rest'])
    await expect(cat).toHaveAttribute('data-mood', 'sleeping')
    await send('rawKeyDown', 'ArrowLeft', 37)
    await send('keyUp', 'ArrowLeft', 37)
    await expect(label).toHaveText('←')
    await expect(cat).toHaveAttribute('data-mood', 'awake')
    await expect(cat.locator('.key-light')).toHaveCSS('opacity', '1')
    await expect(cat).toHaveAttribute('data-mood', 'sleeping')
    setGaze([0, 0, false, 0, 'rest'])
    await expect(cat).toHaveAttribute('data-mood', 'waking')
    for (const [key, vk, text] of [
        ['Shift', 16, 'Shift'],
        ['Shift', 161, 'R⇧'],
        ['Unidentified', 20, 'Caps'],
        ['Unidentified', 112, 'F1'],
        ['Unidentified', 123, 'F12'],
    ] as const) {
        await send('rawKeyDown', key, vk)
        await send('keyUp', key, vk)
        await expect(label).toHaveText(text)
    }
    await send('rawKeyDown', 'Alt', 18)
    await send('keyUp', 'Alt', 18)
    await expect(label).toHaveText('Alt')
    await expect(cat).not.toHaveAttribute('data-highlight')
    await send('rawKeyDown', 'AltGraph', 165)
    await send('keyUp', 'AltGraph', 165)
    await expect(label).toHaveText('RAlt')
    await expect(cat).toHaveAttribute('data-highlight')
    await send('rawKeyDown', '5', 53)
    await send('keyUp', '5', 53)
    await expect(cat).toHaveAttribute('data-key', 'Digit5')
    await send('rawKeyDown', 'Process', 229)
    await send('keyUp', 'Process', 229)
    await send('keyUp', 'a', 65)
    await expect(label).toHaveText('A')
    await expect(cat).toHaveAttribute('data-key', 'KeyA')
    await expect(cat).toHaveAttribute('data-highlight')
    await send('rawKeyDown', 'Backspace', 8)
    await send('keyUp', 'Backspace', 8)
    await expect(label).toHaveText('⌫')
    await expect(label).toBeEmpty()
    const received = await pet.evaluateHandle(() => {
        const keys: string[] = []
        const channel = new BroadcastChannel('aye.pet.keycap')
        channel.onmessage = ({ data }) => {
            if (data) keys.push(data)
        }
        return keys
    })
    await send('rawKeyDown', '5', 101, true)
    await send('keyUp', '5', 101, true)
    await send('keyUp', 'a', 65)
    await send('rawKeyDown', 'Process', 229)
    await search.evaluate((el) => el.blur())
    await send('keyUp', 'a', 65)
    await send('rawKeyDown', 'F8', 119)
    await expect(label).toHaveText('F8')
    expect(await received.jsonValue()).toEqual(['F8'])
    await expect(cat).not.toHaveAttribute('data-highlight')
    await pet.close()
})

test('menu, sampling errors and sleep release the mouse and suppress typing', async ({ page }) => {
    const { cat, setGaze } = await openCat(page)
    setGaze([1, 2, false, 0, 'left'])
    await expect(cat).toHaveAttribute('data-button', 'left')
    await cat.click({ button: 'right' })
    await expect(cat).toHaveAttribute('aria-expanded', 'true')
    await expect(cat).not.toHaveAttribute('data-button')
    await page.keyboard.press('Escape')
    await expect(cat).toHaveAttribute('data-button', 'left')
    await page.evaluate(() => {
        const bridge = Reflect.get(window, '__TAURI_INTERNALS__')
        const original = bridge.invoke
        bridge.invoke = (name: string, args: unknown) => {
            if (name !== 'pet_gaze') return original(name, args)
            bridge.invoke = original
            return Promise.reject(new Error('unavailable'))
        }
    })
    await expect(cat).not.toHaveAttribute('data-button')
    setGaze([1, 2, true, 0, 'input'])
    await expect(cat).toHaveAttribute('data-mood', 'sleeping')
    await expect(cat).not.toHaveAttribute('data-tap')
})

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
    setGaze([0.2, -0.25, false, 0, 'rest'])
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
    setGaze([3, 0, true, 1, 'rest'])
    await expect(cat).toHaveAttribute('data-dock', '1')
    await expect(cat).toHaveAttribute('data-mood', 'sleeping')
    await expect(page.locator('.lids')).toHaveCSS('opacity', '1')
    await cat.click({ position: { x: 68, y: 44 } })
    await expect.poll(() => calls).toEqual(['open_pet_main'])
    setGaze([0.2, 0, false, 1, 'rest'])
    await expect(cat).toHaveAttribute('data-mood', 'waking')
    await expect(page.locator('.lid-right')).toHaveCSS('visibility', 'hidden')
    await expect(cat).toHaveAttribute('data-dock', '0')
    await expect(cat).toHaveAttribute('data-mood', 'awake')
    setGaze([2, 0, false, -1, 'rest'])
    await expect(cat).toHaveAttribute('data-dock', '-1')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(cat).toHaveAttribute('data-dock', '0')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await expect(cat).toHaveAttribute('data-dock', '-1')
})

test('the isolated cat follows the cursor, distinguishes drag and honors reduced motion', async ({ page }) => {
    const { cat, calls, offsets, moveOnCat } = await openCat(page)
    await moveOnCat(28, 84)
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
    setGaze([3, 0, false, 1, 'rest'])
    await expect(cat).toHaveAttribute('data-dock', '1')
    for (const [index, action] of petShortcuts.entries()) {
        await cat.click({ button: 'right', position: { x: 70, y: 44 } })
        await expect(menu.getByRole('menuitem')).toHaveCount(6)
        await expect(cat).toHaveAttribute('aria-expanded', 'true')
        await expect(cat).toHaveCSS('width', '112px')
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
                expect(Math.abs(radius - 105)).toBeLessThan(1)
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
        '488/488/188/188/112/112/1/visible',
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
        [94, 94],
        [-94, 94],
        [94, -94],
        [-94, -94],
    ]) {
        Object.assign(layout, { x, y })
        await cat.click({ button: 'right' })
        await expect.poll(() => cat.boundingBox()).toEqual({ ...restingCat, x: restingCat.x + x, y: restingCat.y + y })
        expect(await page.getByRole('menu').boundingBox()).toEqual({
            x: 94 + x,
            y: 94 + y,
            width: ringSize,
            height: ringSize,
        })
        await cat.click({ button: 'right' })
        await expect(cat).toHaveAttribute('aria-expanded', 'false')
    }
    expect(await page.evaluate(() => Reflect.get(window, 'positions'))).toEqual(
        Array(4).fill([restingCat.x, restingCat.y]),
    )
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
        title: 'Desktop pet',
        locale: 'en-US',
        actions: ['Quick note', 'Add task', 'Local search', 'Agent chat', 'One-time reminder', 'Pet settings'],
        captions: ['Note', 'Task', 'Search', 'Chat', 'Alarm', 'Setup'],
    })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await cat.press('Shift+F10')
    const menu = page.getByRole('menu', { name: 'Desktop pet' })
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
                    if (name === 'list_agent_team_activity') return Reflect.get(window, 'petTeams') ?? []
                    if (name === 'plugin:event|listen' && args.event === 'agent-project-work-changed') {
                        Reflect.set(window, 'petWorkChanged', callbacks[args.handler])
                        return 3
                    }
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

test('approval supersedes the default break and disabling the pet retires its token', async ({ page }) => {
    const { send } = await assistant(page)
    await send('settings')
    const toggle = page.getByRole('switch', { name: '桌面宠物', exact: true })
    await expect(toggle).toBeChecked()
    const notice = () => page.evaluate(() => Reflect.get(window, 'petNotice') as PetNotice | null)
    await page.evaluate(() => {
        const channel = new BroadcastChannel('aye.pet.reactions')
        channel.postMessage('break')
        channel.close()
    })
    await expect.poll(notice).toMatchObject({ kind: 'break' })
    await page.evaluate(() => {
        Reflect.set(window, 'petTeams', [
            { id: 'foo', projectId: 'bar', status: 'awaitingCheck', objective: 'private' },
        ])
        Reflect.get(window, 'petWorkChanged')({})
    })
    await expect.poll(notice).toMatchObject({ kind: 'approval', complete: '查看请求' })
    const approval = (await notice())!
    expect(JSON.stringify(approval)).not.toContain('private')
    await toggle.press('Space')
    await expect.poll(notice).toBeNull()
    await page.evaluate(
        (token) => Reflect.get(window, 'noticeListener')({ payload: { token, action: 'open' } }),
        approval.token,
    )
    await expect(toggle).not.toBeChecked()
})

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

test('loading pet settings respects keyboard focus moved during navigation', async ({ page }) => {
    const { send } = await assistant(page)
    let release!: () => void
    const ready = new Promise<void>((resolve) => (release = resolve))
    await page.route('**/SettingsPage*', async (route) => {
        await ready
        await route.continue()
    })
    await send('settings')
    const account = page.getByRole('button', { name: '账号', exact: true })
    await account.focus()
    release()
    await expect(page.getByRole('switch', { name: '桌面宠物' })).toBeVisible()
    await expect(account).toBeFocused()
    await send('settings')
    await expect(page.getByRole('switch', { name: '桌面宠物' })).toBeFocused()
})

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
    const toggle = page.getByRole('switch', { name: '桌面宠物' })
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
