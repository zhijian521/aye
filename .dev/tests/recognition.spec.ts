import { expect, test, type Locator } from '@playwright/test'
import { minimumViewport } from './fixtures/desktop-viewport'

import { matchText, parseMatchInput } from '../../app/src/features/fantasy-assistant/recognition/match'

const match = (scene: Parameters<typeof matchText>[0], ...lines: string[]) =>
    matchText(scene, parseMatchInput(lines.join('\n')))

test('matches character fields independently and preserves evidence and conflicts', { tag: '@logic' }, () => {
    const match = matchText(
        'character',
        parseMatchInput('[{"id":"n","text":"名 称 ： 小 甲"},{"id":"l","text":"等 级 ： １７５"}]'),
    )
    expect(match.status).toBe('matched')
    expect(match.candidates[0].source.map(({ id }) => id)).toEqual(['n', 'l'])
    expect(match.candidates[0].fields.map(({ value }) => value)).toEqual(['小甲', '175'])
    expect(matchText('character', parseMatchInput('名称:甲\n昵称:乙\n等级:175.1')).candidates[0].uncertain).toEqual([
        '名称有多个不同候选',
        '没有可靠的等级',
    ])
    expect(matchText('character', parseMatchInput('等级:201')).status).toBe('no-match')
    expect(() => parseMatchInput('[{"id":"n","text":"a"},{"id":"n","text":"b"}]')).toThrow('文字块 ID 不能重复')
    expect(() => parseMatchInput('a\n'.repeat(200))).toThrow('200 行')
})

test('keeps folded ghost tasks distinct and does not repair uncertain numbers', { tag: '@logic' }, () => {
    const result = match(
        'ghost',
        '钟馗抓鬼（第1个）：去建邺204，',
        '107附近抓辰时二刻。',
        '降服千年厉鬼：去碗子山的（60，141）处。',
    )
    expect(result.status).toBe('matched')
    expect(result.candidates.map(({ kind, position }) => [kind, position?.precision])).toEqual([
        ['小鬼', 'range'],
        ['大鬼', 'point'],
    ])
    expect(result.candidates[0].fields[0].value).toBe('建邺城')
    for (const input of ['去碗子山600，45附近', '去江南野外134,5q附近', '去江南野外0,0附近', '去江南野外134,54抓鬼']) {
        const result = match('ghost', `钟馗抓鬼：${input}`)
        expect(result.status).toBe('ambiguous')
        expect(result.candidates[0].position).toBeUndefined()
    }
    expect(match('ghost', '降服千年厉鬼：去海底迷宫一层0,0附近').candidates[0].position?.precision).toBe('whole')
})

test(
    'reports announcement destinations, not introductory maps, and ignores non-system and result messages',
    { tag: '@logic' },
    () => {
        const result = match(
            'announcement',
            '[世界]二十八星宿降临花果山。',
            '［系统］花果山挖宝时在妖王脑袋上敲出了一个大包，妖王气得正在',
            '女娲神迹寻衅闹事，各路英雄快前往平乱啊！',
            '【系统】突然受到少侠的惊扰，一群携带宝贝的梦魇夜叉又跑到了花果山，',
            '三界勇士们赶紧去寻找他们吧！',
            '[系统]二十八星宿降临花果山、',
            '龙宫，等待有缘人。',
            '[系统]二十八星宿被击败，新的挑战者现身了。',
            '[系统]（衣冠古丘）剑灵开古丘！大唐国境（321，123）处忽然出现一座诡异的墓碑，',
            '[系统]少侠挖塌了妖怪的房子，妖怪正在碗子山四处肆虐！',
            '[系统]少侠砸坏了怪物幼儿园，一群宝宝正在',
            '建邺城哭闹！',
        )
        expect(result.status).toBe('matched')
        expect(result.candidates.map(({ kind, fields }) => [kind, fields.map(({ value }) => value)])).toEqual([
            ['妖王', ['女娲神迹']],
            ['梦魇夜叉', ['花果山']],
            ['星宿', ['花果山', '龙宫']],
            ['衣冠古丘', ['大唐国境', '321, 123']],
            ['封妖', ['碗子山']],
            ['幼儿园', ['建邺城']],
        ])
    },
)

test('ghost hunt tests task text offline and replaces stale or unavailable maps', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.route('**/game/maps/boyuedong.webp', (route) => route.fulfill({ status: 404 }))
    await page.goto('/')
    await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '梦幻助手' }).click()
    await page.getByRole('navigation', { name: '梦幻助手二级导航' }).getByRole('button', { name: '捉鬼助手' }).click()
    const ghost = page.getByRole('region', { name: '捉鬼助手', exact: true })
    const maps = ghost.getByRole('region', { name: '任务地图' })
    const settings = ghost.getByRole('region', { name: '识别设置' })
    const heading = ghost
        .locator('header')
        .filter({ has: page.getByRole('heading', { name: '捉鬼助手', exact: true }) })
    const text = settings.getByRole('textbox', { name: '测试文本' })
    const match = settings.getByRole('button', { name: '测试识别' })
    const refresh = heading.getByRole('button', { name: '列出窗口' })
    const start = heading.getByRole('button', { name: '开始识别' })
    const menu = page.getByRole('navigation', { name: '梦幻助手二级导航' })
    const testMode = page.getByRole('switch', { name: '捉鬼测试模式' })
    async function toggleTestMode(enabled: boolean) {
        await menu.getByRole('button', { name: '助手设置' }).click()
        await expect(testMode).toBeChecked({ checked: !enabled })
        await testMode.press('Space')
        await expect(testMode).toBeFocused()
        await expect(testMode).toBeChecked({ checked: enabled })
        await menu.getByRole('button', { name: '捉鬼助手' }).click()
        await expect(settings).toBeVisible()
    }
    await expect(maps).toContainClass('is-raised')
    await expect(settings).toContainClass('is-raised')
    await expect(settings.getByRole('status')).toHaveClass(/is-raised/)
    await expect(ghost.getByRole('button', { name: '截图与原文' })).toHaveCount(0)
    await expect(testMode).toHaveCount(0)
    await expect(text).toHaveCount(0)
    await expect(match).toHaveCount(0)
    await toggleTestMode(true)
    await expect(text).toHaveValue('钟馗抓鬼：去建邺城（204，107）附近抓鬼。')
    await expect(heading.getByRole('button')).toHaveText(['刷新', '开始识别'])
    await expect(settings.getByRole('button', { name: /列出窗口|开始识别/ })).toHaveCount(0)
    for (const width of [1340, minimumViewport.width]) {
        await page.setViewportSize({ width, height: minimumViewport.height })
        const refreshBox = (await refresh.boundingBox())!
        const startBox = (await start.boundingBox())!
        const headingBox = (await heading.boundingBox())!
        expect(refreshBox.x + refreshBox.width).toBeLessThan(startBox.x)
        expect(refreshBox.y).toBeCloseTo(startBox.y, 0)
        expect(startBox.x + startBox.width).toBeCloseTo(headingBox.x + headingBox.width, 0)
        expect(await ghost.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    }
    expect((await text.boundingBox())?.y).toBeGreaterThan(
        (await settings.getByRole('switch', { name: '高概率区域' }).boundingBox())!.y,
    )
    await match.press('Enter')
    await expect(maps.getByRole('status')).toHaveText('测试结果')
    await expect(maps.getByRole('img', { name: '建邺城地图' })).toBeVisible()
    await toggleTestMode(false)
    await expect(text).toHaveCount(0)
    await expect(match).toHaveCount(0)
    await expect(maps.getByRole('status')).toHaveCount(0)
    await expect(maps.getByRole('img')).toHaveCount(0)
    await toggleTestMode(true)
    await expect(text).toHaveValue('钟馗抓鬼：去建邺城（204，107）附近抓鬼。')
    await text.clear()
    await expect(match).toBeDisabled()
    await text.fill('钟馗抓鬼：去建邺204，107附近抓鬼。\n降服千年厉鬼：去碗子山的（60，141）处。')
    await match.press('Enter')
    await expect(maps.getByText('小鬼', { exact: true })).toHaveClass(/is-raised/)
    await expect(maps.getByText('大鬼', { exact: true })).toHaveClass(/is-raised/)
    await expect(ghost.getByRole('img', { name: '建邺城地图' })).toBeVisible()
    await expect(ghost.getByRole('img', { name: '碗子山地图' })).toBeVisible()
    await expect(ghost.getByText('坐标 204, 107 · 官方 ±50')).toBeVisible()
    await expect(ghost.getByText('坐标 60, 141 · 精确点')).toBeVisible()
    await text.fill('钟馗抓鬼：去波月洞30，60附近抓鬼。')
    await expect(ghost.getByRole('img', { name: '建邺城地图' })).toHaveCount(0)
    await match.press('Enter')
    await expect(ghost.getByText('坐标示意，非游戏地图', { exact: false })).toBeVisible()
    await text.fill('钟馗抓鬼：去碗子山600，45附近抓鬼。')
    await match.press('Enter')
    await expect(ghost.getByText('提示点超出地图坐标域，请核对')).toBeVisible()
    await expect(ghost.getByRole('img', { name: /地图/ })).toHaveCount(0)
    await text.fill('没有任务的文字')
    await match.press('Enter')
    await expect(maps.getByText('未从测试文本中识别到捉鬼任务。')).toBeVisible()
    await text.fill('[{')
    await match.press('Enter')
    await expect(settings.getByRole('alert')).toBeVisible()
    await toggleTestMode(false)
    await expect(settings.getByRole('alert')).toHaveCount(0)
    expect(await ghost.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
})

test('game reminders use raised panels, a header toolbar and animated disclosures across window sizes', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '梦幻助手' }).click()
    await page.getByRole('navigation', { name: '梦幻助手二级导航' }).getByRole('button', { name: '游戏提醒' }).click()
    const reminder = page.getByRole('region', { name: '游戏提醒', exact: true })
    const heading = reminder
        .locator('header')
        .filter({ has: page.getByRole('heading', { name: '游戏提醒', exact: true }) })
    const recent = reminder.getByRole('region', { name: '最近提醒' })
    const settings = reminder.getByRole('region', { name: '监听设置' })
    const refresh = heading.getByRole('button', { name: '列出窗口' })
    const start = heading.getByRole('button', { name: '开始监听' })
    await expect(heading.getByRole('button')).toHaveText(['刷新', '开始监听'])
    await expect(recent).toContainClass('is-raised')
    await expect(settings).toContainClass('is-raised')
    await expect(settings.getByRole('status')).toHaveClass(/is-raised/)
    await expect(settings.getByText('封妖', { exact: true })).toHaveClass(/is-raised/)
    await expect(settings.getByRole('button', { name: /列出窗口|开始监听/ })).toHaveCount(0)
    await expect(settings.getByLabel('目标窗口')).toBeVisible()
    await expect(settings.getByLabel('目标窗口')).toBeDisabled()
    await expect(refresh).toBeDisabled()
    await expect(start).toBeDisabled()
    for (const width of [1340, minimumViewport.width]) {
        await page.setViewportSize({ width, height: minimumViewport.height })
        const refreshBox = (await refresh.boundingBox())!
        const startBox = (await start.boundingBox())!
        const headingBox = (await heading.boundingBox())!
        await reminder.locator('.recognition-page').evaluate((node, compact) => {
            node.style.maxInlineSize = compact ? '600px' : ''
        }, width === minimumViewport.width)
        const recentBox = (await recent.boundingBox())!
        const settingsBox = (await settings.boundingBox())!
        expect(refreshBox.x + refreshBox.width).toBeLessThan(startBox.x)
        expect(refreshBox.y).toBeCloseTo(startBox.y, 0)
        expect(startBox.x + startBox.width).toBeCloseTo(headingBox.x + headingBox.width, 0)
        if (width === 1340) expect(recentBox.x + recentBox.width).toBeLessThan(settingsBox.x)
        else expect(recentBox.y + recentBox.height).toBeLessThan(settingsBox.y)
        expect(await reminder.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    }
    const folds = [
        { summary: '识别文字', content: recent.getByText('暂无识别记录。') },
        { summary: '使用说明', content: settings.getByText(/优先选择游戏的独立聊天窗口/) },
        { summary: '封妖地图', content: settings.getByRole('group', { name: '封妖地图' }) },
    ]
    for (const reducedMotion of ['no-preference', 'reduce'] as const) {
        await page.emulateMedia({ reducedMotion })
        for (const { summary, content } of folds) {
            const trigger = reminder.locator('summary', { hasText: summary })
            const disclosure = reminder.locator('details').filter({ has: page.getByText(summary, { exact: true }) })
            await expect(disclosure).toHaveClass(/zj-disclosure/)
            await expect(content).not.toBeVisible()
            await trigger.press('Enter')
            await expect(content).toBeVisible()
            await expect(trigger).toBeFocused()
            const transition = await trigger
                .locator('svg')
                .evaluate((element) => getComputedStyle(element).transitionDuration)
            if (reducedMotion === 'reduce') expect(transition).toBe('0s')
            else expect(parseFloat(transition)).toBeGreaterThan(0)
            await trigger.press('Space')
            await expect(content).not.toBeVisible()
            await expect(trigger).toBeFocused()
        }
    }
})

test('watching preselects the relevant window, deduplicates results and stops on navigation', async ({ page }) => {
    const gameWindowTitle = '梦幻西游 ONLINE - ' + '测试角色的完整游戏窗口标题'.repeat(12)
    const chatWindowTitle = '梦幻西游 聊天窗口 - ' + '可以在选项中阅读的完整聊天窗口标题'.repeat(12)
    async function expectCenteredTitle(field: Locator, title: string) {
        const selected = field.locator('selectedcontent')
        await expect(selected).toHaveText(title)
        await expect(selected).toHaveCSS('white-space', 'nowrap')
        await expect(selected).toHaveCSS('text-overflow', 'ellipsis')
        await expect(selected).toHaveCSS('text-align', 'center')
        const { x, y, width, height } = (await selected.boundingBox())!
        const control = (await field.boundingBox())!
        expect(Math.abs(x + width / 2 - (control.x + control.width / 2))).toBeLessThan(1)
        expect(Math.abs(y + height / 2 - (control.y + control.height / 2))).toBeLessThan(1)
        expect(x + width).toBeLessThan(control.x + control.width - 20)
        expect(await selected.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
    }
    const releases: number[] = []
    const captures: number[] = []
    const spoken: string[] = []
    const startedOffers: number[] = []
    const finishReads: (() => void)[] = []
    const screenshotLanguages: (string | undefined)[] = []
    await page.exposeFunction('reminderVoiceTest', (text: string) => {
        spoken.push(text)
    })
    let currentSession = 12
    let noTask = false
    await page.exposeFunction(
        'windowCaptureTest',
        (command: string, args: { offer?: number; session?: number } = {}, language?: string) => {
            if (command === 'recognize_screenshot') {
                screenshotLanguages.push(language)
                return {
                    engine: 'ncnn / Vulkan',
                    language: 'zh-Hans-CN',
                    width: 800,
                    height: 600,
                    lines: [{ id: 'screenshot', text: '[系统]二十八星宿降临花果山。' }],
                }
            }
            if (command === 'list_capture_windows')
                return [
                    { id: 6, title: '记事本' },
                    { id: 7, title: gameWindowTitle },
                    { id: 8, title: chatWindowTitle },
                ]
            if (command === 'start_window_capture' && args.offer !== undefined) {
                startedOffers.push(args.offer)
                return ++currentSession
            }
            if (command === 'read_window_capture') {
                captures.push(args.session!)
                const texts =
                    args.session === 13
                        ? [
                              '[系统]少侠在傲来国挖塌了妖怪的房子，妖怪正在建邺城四处肆虐。',
                              '[系统]二十八星宿降临花果山。',
                              '[系统]少侠挖宝在妖王脑袋上敲出一个大包，妖王气得正在长寿郊外寻衅闹事。',
                          ]
                        : noTask
                          ? ['空白任务栏']
                          : ['钟馗抓鬼：去建邺204，107附近抓鬼。', '降服千年厉鬼：去腕孑山的（60，141）处。']
                const announcements =
                    args.session === 13 && captures.length === 1
                        ? [
                              { id: 'fengyao', kind: 'fengyao', scene: '建邺城', text: texts[0], at: Date.now() },
                              { id: 'stars', kind: 'stars', scene: '花果山', text: texts[1], at: Date.now() },
                              { id: 'yaowang', kind: 'yaowang', scene: '长寿郊外', text: texts[2], at: Date.now() },
                          ]
                        : []
                return new Promise((resolve) => {
                    finishReads.push(() =>
                        resolve({
                            width: 800,
                            height: 600,
                            lines: texts.map((text, index) => ({ id: String(index), text })),
                            announcements,
                        }),
                    )
                })
            }
            if (command === 'stop_window_capture') releases.push(args.session!)
        },
    )
    await page.addInitScript(() => {
        const host = window as unknown as {
            windowCaptureTest: (cmd: string, payload: unknown, language?: string) => Promise<unknown>
            reminderVoiceTest: (text: string) => Promise<void>
        }
        Object.defineProperty(window, 'speechSynthesis', {
            configurable: true,
            value: {
                speak: (utterance: SpeechSynthesisUtterance) => {
                    void host.reminderVoiceTest(utterance.text)
                },
            },
        })
        Object.assign(window, {
            isTauri: true,
            __TAURI_INTERNALS__: {
                metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
                transformCallback: () => 1,
                invoke: (cmd: string, payload: unknown, options?: { headers?: Record<string, string> }) =>
                    host.windowCaptureTest(cmd, payload, options?.headers?.['x-aye-ocr-language']),
            },
            __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
        })
    })
    await page.clock.install()
    await page.setViewportSize(minimumViewport)
    await page.goto('/')
    await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '梦幻助手' }).click()
    const menu = page.getByRole('navigation', { name: '梦幻助手二级导航' })
    const primary = page
        .getByRole('navigation', { name: '一级导航' })
        .getByRole('button', { name: '梦幻助手', exact: true })
    await primary.press('ArrowRight')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await menu.getByRole('button', { name: '助手设置' }).click()
    await expect(page.getByRole('region', { name: '提醒偏好' })).toBeVisible()
    await expect(page.getByRole('region', { name: '游戏文字识别' })).toHaveCount(0)
    await page.getByRole('button', { name: '语音试听' }).press('Enter')
    await expect.poll(() => spoken).toEqual(['游戏提醒语音播报试听。'])
    await expect(page.getByRole('switch', { name: '语音播报' })).not.toBeChecked()
    await page.getByRole('switch', { name: '捉鬼测试模式' }).press('Space')
    await primary.press('ArrowRight')
    await menu.getByRole('button', { name: '游戏提醒' }).click()
    const capture = page.getByRole('region', { name: '窗口监听' })
    const reminder = page.getByRole('region', { name: '游戏提醒', exact: true })
    const reminderHeading = reminder
        .locator('header')
        .filter({ has: page.getByRole('heading', { name: '游戏提醒', exact: true }) })
    await expect(capture.getByRole('region', { name: '最近提醒' })).toBeVisible()
    const start = reminderHeading.getByRole('button', { name: '开始监听' })
    const targetWindow = capture.getByLabel('目标窗口')
    await expect(targetWindow).toHaveValue('8')
    await expect(targetWindow).toHaveAttribute('title', `${chatWindowTitle} · #8`)
    await expectCenteredTitle(targetWindow, `${chatWindowTitle} · #8`)
    expect((await targetWindow.boundingBox())!.height).toBeLessThan(42)
    await targetWindow.press('Space')
    await expect.poll(() => targetWindow.evaluate((el) => el.matches(':open'))).toBe(true)
    await expect(targetWindow.locator('option:checked')).toHaveText(`${chatWindowTitle} · #8`)
    await expect(targetWindow.locator('option:checked')).toHaveCSS('white-space', 'normal')
    await targetWindow.press('Escape')
    await expect(targetWindow).toBeFocused()
    await page.setViewportSize({ width: 1280, height: 900 })
    await expect(start).toBeEnabled()
    expect(startedOffers).toEqual([])
    await expect(capture.getByRole('button', { name: /试听/ })).toHaveCount(0)
    await expect(capture.getByRole('switch', { name: '语音播报' })).not.toBeChecked()
    await capture.getByRole('switch', { name: '语音播报' }).press('Space')
    const filters = capture.getByRole('region', { name: '提醒类型' })
    await filters.getByRole('switch', { name: '妖王提醒', exact: true }).press('Space')
    await expect(filters.locator('img[src$="reminder-fengyao.webp"]')).toBeVisible()
    const stars = filters.getByRole('switch', { name: '二十八星宿提醒' })
    await expect(stars).not.toBeChecked()
    await stars.press('Space')
    await expect(stars).toBeChecked()
    await stars.press('Space')
    const mapFilter = filters.locator('summary', { hasText: '封妖地图' })
    await expect(mapFilter).toHaveText('封妖地图')
    await mapFilter.press('Enter')
    await expect(filters.getByRole('button', { name: '全部地图' })).toHaveCount(0)
    await filters.getByRole('checkbox', { name: '建邺城' }).press('Space')
    await expect(filters.getByText('封妖地图 · 已选 1 个')).toBeVisible()
    await filters.getByText('封妖地图 · 已选 1 个').press('Space')
    await expect(filters.getByRole('checkbox', { name: '建邺城' })).not.toBeVisible()
    await filters.getByText('封妖地图 · 已选 1 个').press('Enter')
    await expect(filters.getByRole('checkbox', { name: '建邺城' })).toBeChecked()
    await reminderHeading.getByRole('button', { name: '刷新窗口列表' }).press('Enter')
    await expect(capture.getByLabel('目标窗口')).toHaveValue('8')
    await expect(start).toBeEnabled()
    expect(captures).toEqual([])
    await reminderHeading.getByRole('button', { name: '刷新窗口列表' }).focus()
    await page.keyboard.press('Tab')
    await expect(start).toBeFocused()
    await start.press('Enter')
    await expect.poll(() => captures).toEqual([13])
    await page.clock.fastForward(80)
    finishReads[0]()
    await expect.poll(() => captures).toEqual([13, 13])
    await expect(capture.getByText(/识别耗时/)).not.toBeVisible()
    const transcript = capture.locator('details').filter({ has: page.locator('summary', { hasText: '识别文字' }) })
    await transcript.locator('summary').press('Enter')
    await expect(transcript.getByText(/识别耗时 \d+ ms/)).toBeVisible()
    await expect(transcript.getByText(/二十八星宿降临花果山/)).toBeVisible()
    await expect(capture.getByText('距上次识别 —')).toBeVisible()
    const result = capture.getByRole('listitem', { name: '封妖 · 建邺城' })
    await expect(result).toHaveCount(1)
    await expect(result.getByText('封妖', { exact: true })).toHaveClass(/is-raised/)
    await expect.poll(() => spoken).toEqual(['游戏提醒语音播报试听。', '封妖，建邺城', '妖王，长寿郊外'])
    await expect.poll(() => captures).toEqual([13, 13])
    await page.clock.fastForward(80)
    expect(captures).toHaveLength(2)
    finishReads[1]()
    await expect(capture.getByText(/距上次识别 \d+ ms/)).toBeVisible()
    await expect.poll(() => captures).toEqual([13, 13, 13])
    expect(spoken).toHaveLength(3)
    await expect(result).toHaveCount(1)
    await expect(capture.getByRole('listitem', { name: '星宿 · 花果山' })).toHaveCount(0)
    await expect(result.getByText('[系统]少侠', { exact: false })).not.toBeVisible()
    await result.locator('summary').press('Enter')
    await expect(result.getByText('[系统]少侠', { exact: false })).toBeVisible()
    await result.getByRole('button', { name: '查看原文与候选' }).click()
    const matching = page.getByRole('region', { name: '文字匹配' })
    await expect(matching).toContainClass('is-raised')
    await expect(matching).toContainText('找到候选')
    await expect(matching.getByRole('heading', { name: '手动匹配与原文' })).toBeFocused()
    await matching.getByText('查看原文依据').press('Enter')
    await expect(matching.getByText('挖塌了妖怪的房子', { exact: false }).first()).toBeVisible()
    const screenshot = page.getByRole('region', { name: '截图文字识别' })
    await expect(screenshot).toContainClass('is-raised')
    await screenshot.getByLabel('截图文件（PNG / JPEG，8 MiB 以内）').setInputFiles({
        name: 'task.png',
        mimeType: 'image/png',
        buffer: Buffer.from('test image'),
    })
    await screenshot.getByRole('button', { name: '识别图片' }).press('Enter')
    await expect(screenshot.getByRole('status')).toContainText('ncnn / Vulkan')
    expect(screenshotLanguages).toEqual(['zh-Hans-CN'])
    await screenshot.getByRole('button', { name: '用识别文字匹配' }).press('Enter')
    await expect(matching).toContainText('花果山')
    await expect(matching.getByRole('heading', { name: '手动匹配与原文' })).toBeFocused()
    await matching.getByLabel('原始文本或文字块 JSON').fill('[{')
    await matching.getByRole('button', { name: '匹配文字' }).press('Enter')
    await expect(matching.getByRole('alert')).toContainText('文字块 JSON 无效')

    await page
        .getByRole('navigation', { name: '一级导航', exact: true })
        .getByRole('button', { name: '工作台', exact: true })
        .click()
    const toolbar = page.locator('.shell-header')
    await expect(toolbar.getByRole('button', { name: '停止监听' })).toBeVisible()
    await expect(toolbar.locator('.workspace-reminder-listening [role="status"]')).toContainText('封妖 · 建邺城')
    await page
        .getByRole('navigation', { name: '一级导航', exact: true })
        .getByRole('button', { name: '梦幻助手', exact: true })
        .click()
    const reminderNavigation = page.getByRole('navigation', { name: '梦幻助手二级导航', exact: true })
    await reminderNavigation.getByRole('button', { name: '游戏提醒', exact: true }).click()
    await expect(
        page
            .getByRole('region', { name: '游戏提醒', exact: true })
            .locator('header')
            .getByRole('button', { name: '停止监听' }),
    ).toBeVisible()
    await expect(capture.getByRole('listitem', { name: '封妖 · 建邺城' })).toHaveCount(1)
    await expect.poll(() => captures).toEqual([13, 13, 13])
    finishReads[2]()
    await expect.poll(() => captures).toEqual([13, 13, 13, 13])

    await reminderNavigation.getByRole('button', { name: '捉鬼助手' }).click()
    const ghost = page.getByRole('region', { name: '捉鬼助手', exact: true })
    await ghost.getByRole('button', { name: '开始识别' }).press('Enter')
    await page.getByRole('dialog', { name: '切换窗口识别' }).getByRole('button', { name: '取消' }).click()
    await expect(page.getByRole('region', { name: '任务地图' })).toBeVisible()
    await expect(page.getByRole('region', { name: '识别设置' })).toBeVisible()
    expect(releases).toEqual([])

    const maps = ghost.getByRole('region', { name: '任务地图' })
    const heading = ghost
        .locator('header')
        .filter({ has: page.getByRole('heading', { name: '捉鬼助手', exact: true }) })
    const startGhost = heading.getByRole('button', { name: '开始识别' })
    const testGhost = ghost.getByRole('button', { name: '测试识别' })
    await expect(ghost.getByRole('switch', { name: /测试模式/ })).toHaveCount(0)
    await testGhost.press('Enter')
    await expect(maps.getByRole('status')).toHaveText('测试结果')
    const ghostWindow = ghost.getByLabel('监听窗口')
    await expect(ghostWindow).toHaveValue('7')
    await expect(ghostWindow).toHaveAttribute('title', `${gameWindowTitle} · #7`)
    await expectCenteredTitle(ghostWindow, `${gameWindowTitle} · #7`)
    await expect(startGhost).toBeEnabled()
    expect(startedOffers).toEqual([8])
    await heading.getByRole('button', { name: '刷新窗口列表' }).focus()
    await page.keyboard.press('Tab')
    await expect(startGhost).toBeFocused()
    await startGhost.press('Enter')
    await page.getByRole('dialog', { name: '切换窗口识别' }).getByRole('button', { name: '停止提醒并切换' }).click()
    await expect.poll(() => releases).toEqual([13])
    finishReads[3]()
    await page.clock.fastForward(10_000)
    await expect.poll(() => startedOffers).toEqual([8, 7])
    await expect.poll(() => captures).toEqual([13, 13, 13, 13, 14])
    finishReads[4]()
    await expect.poll(() => captures).toHaveLength(6)
    await expect(ghost.getByText(/识别耗时/)).not.toBeVisible()
    const ghostText = maps.locator('details').filter({ has: page.locator('summary', { hasText: '识别文字' }) })
    await ghostText.locator('summary').press('Space')
    await expect(ghostText.getByText(/识别耗时 \d+ ms/)).toBeVisible()
    await expect(ghostText.getByText(/钟馗抓鬼：去建邺204，107附近抓鬼。/)).toBeVisible()
    await expect(ghostText.getByText(/去腕孑山的/)).toBeVisible()
    await expect(ghost.getByText('距上次识别 —')).toBeVisible()
    await expect(heading.getByRole('button', { name: '刷新窗口列表' })).toBeDisabled()
    await expect(testGhost).toHaveCount(0)
    await expect(maps.getByText('测试结果')).toHaveCount(0)
    const oldMap = maps.getByRole('img', { name: '建邺城地图' })
    await expect(oldMap).toHaveAttribute('src', /game\/maps\/jianyecheng\.webp$/)
    await expect.poll(() => oldMap.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0)
    await expect(maps.getByRole('img', { name: '碗子山地图' })).toBeVisible()
    await expect(maps.getByText('官方 ±50', { exact: true })).toBeVisible()
    await expect(maps.getByText('高概率区域', { exact: true })).toBeVisible()
    await ghost.getByRole('switch', { name: '高概率区域' }).press('Space')
    await expect(maps.getByText('高概率区域', { exact: true })).toHaveCount(0)
    await expect(maps.getByText('官方 ±50', { exact: true })).toBeVisible()
    noTask = true
    await expect.poll(() => captures).toEqual([13, 13, 13, 13, 14, 14])
    finishReads[5]()
    await expect.poll(() => captures).toEqual([13, 13, 13, 13, 14, 14, 14])
    finishReads[6]()
    await expect(ghost.getByText(/距上次识别 \d+ ms/)).toBeVisible()
    await expect(ghostText.getByText('空白任务栏')).toBeVisible()
    await expect(ghostText.getByText(/钟馗抓鬼/)).toHaveCount(0)
    await expect(maps.getByText('等待识别任务栏')).toBeVisible()
    await expect(oldMap).toHaveCount(0)
    await ghost.getByRole('button', { name: '停止识别' }).press('Enter')
    await expect.poll(() => releases).toEqual([13, 14])
    finishReads[7]()
    await page.clock.fastForward(80)
    expect(captures).toHaveLength(8)
    await expect(ghost.getByRole('button', { name: '列出窗口' })).toBeFocused()
    await expect(ghostText.getByText('暂无识别记录。')).toBeVisible()
    await expect(testGhost).toBeVisible()
    await expect(maps.getByText('测试结果')).toHaveCount(0)
    await expect(ghost.getByRole('region', { name: '截图文字识别' })).toHaveCount(0)
    await expect(startGhost).toBeDisabled()
    await menu.getByRole('button', { name: '游戏提醒' }).click()
    await expect(capture.getByText('封妖地图 · 已选 1 个')).toBeVisible()
    await expect(capture.getByRole('switch', { name: '语音播报' })).toBeChecked()
})
