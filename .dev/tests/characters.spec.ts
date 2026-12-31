import { expect, test, type Locator, type Page } from '@playwright/test'
import { minimumViewport } from './fixtures/desktop-viewport'

import type { CharacterDraft, CharacterProfile } from '../../app/src/contracts/characters'

async function mockCharacters(
    page: Page,
    records: CharacterProfile[],
    ocr?: () => string[][] | Promise<string[][]>,
    failedLoads = 0,
) {
    const referenced = new Set<string>()
    await page.exposeFunction(
        'characterTestInvoke',
        async (cmd: string, payload?: { id?: string; draft?: CharacterDraft; expectedRevision?: number }) => {
            if (cmd === 'list_point_cards') return { roles: [], sessions: [], unitCoins: 15000 }
            if (cmd === 'list_stock_items') return [{ id: 'ring', category: '灵饰', name: '金麟绕', quantity: 2 }]
            if (cmd === 'recognize_screenshot' && ocr)
                return {
                    engine: 'mock',
                    language: 'zh-Hans-CN',
                    width: 600,
                    height: 800,
                    lines: (await ocr()).flatMap((row, y) =>
                        row.map((text, x) => ({
                            text,
                            id: [x, y].join('-'),
                            bounds: { x: 10 + x * 110, y: 8 + y * 40, width: 86, height: 28 },
                        })),
                    ),
                }
            if (cmd === 'recognize_screenshot')
                return {
                    engine: 'mock',
                    language: 'zh-Hans-CN',
                    width: 820,
                    height: 340,
                    lines: [
                        '名称：测试角色',
                        '等级：109',
                        '速度：708',
                        '攻击修炼等级：11/20修炼经验：30/1910',
                        '强身术120',
                        '为官之道105',
                    ].map((text, i) => ({ text, id: String(i), bounds: { x: 30, y: 50 * i, width: 300, height: 30 } })),
                }
            if (cmd === 'list_characters') {
                if (failedLoads > 0) {
                    failedLoads--
                    return 'read-failed'
                }
                return records.filter((p, i) => records.findIndex((v) => v.draft.id === p.draft.id) === i)
            }
            if (cmd === 'list_character_history') return records.filter((p) => p.draft.id === payload?.id)
            if (cmd === 'remove_character' && payload?.id) {
                const current = records.find((p) => p.draft.id === payload.id)
                expect(current).toBeDefined()
                expect(payload.expectedRevision).toBe(current?.revision)
                if (referenced.has(payload.id)) return 'character-referenced'
                records.splice(0, records.length, ...records.filter((p) => p.draft.id !== payload.id))
                return null
            }
            if (cmd === 'save_character' && payload?.draft) {
                const previous = records.find((p) => p.draft.id === payload.draft?.id)?.revision ?? 0
                expect(payload.expectedRevision).toBe(previous)
                const saved = { draft: payload.draft, revision: previous + 1, savedAt: '2026-11-02T10:00:00Z' }
                records.unshift(saved)
                return saved
            }
            return []
        },
    )
    await page.addInitScript(() => {
        const host = window as unknown as { characterTestInvoke: (cmd: string, payload: unknown) => unknown }
        Object.assign(window, {
            isTauri: true,
            __TAURI_INTERNALS__: {
                metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
                transformCallback: () => 1,
                invoke: async (cmd: string, payload: unknown) => {
                    const result = await host.characterTestInvoke(cmd, payload)
                    if (result === 'character-referenced' || result === 'read-failed') throw result
                    return result
                },
            },
            __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
        })
    })
    return referenced
}

async function openRoster(page: Page) {
    await page.goto('/')
    await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '梦幻助手' }).click()
    await page
        .getByRole('navigation', { name: '梦幻助手二级导航' })
        .getByRole('button', { name: '角色档案', exact: true })
        .press('Enter')
    return page.getByRole('region', { name: '角色档案', exact: true })
}

async function chooseProfileAction(card: Locator, name: string) {
    await card.getByRole('button', { name: '更多操作' }).click()
    await card.getByRole('group', { name: '更多操作' }).getByRole('button', { name }).click()
}

test('roster sorting uses the card header, keeps panes by ID and remembers only the local order', async ({ page }) => {
    await page.setViewportSize({ width: 1620, height: 900 })
    const records = ['青竹', '明月', '云松'].map((name, i) => ({
        draft: { id: 'p' + i, name, server: '', school: '龙宫', level: 100, metrics: [], equipment: [], pets: [] },
        revision: 1,
        savedAt: '2026-12-19T10:00:00Z',
    }))
    await mockCharacters(page, records)
    const section = await openRoster(page)
    const names = section.locator('.character-head .name')
    const card = section.getByRole('region', { name: '青竹的角色档案' })
    const handle = card.locator('.character-identity')
    const order = ['青竹', '明月', '云松']
    const moved = ['明月', '青竹', '云松']
    await expect(names).toHaveText(order)
    await card.getByRole('tab', { name: '师门' }).click()
    const a = (await handle.boundingBox())!
    const b = (await section.locator('.character-identity').nth(1).boundingBox())!
    const drag = async () => {
        await page.mouse.move(a.x + 30, a.y + 30)
        await page.mouse.down()
        await expect(card).toContainClass('is-dragging')
        await page.mouse.move(b.x + 30, b.y + 30, { steps: 12 })
        await page.mouse.up()
    }
    await page.mouse.move(a.x + 30, a.y + 30)
    await page.mouse.down()
    await page.mouse.move(b.x + 30, b.y + 30)
    await page.mouse.up()
    await expect(names).toHaveText(order)
    await drag()
    await expect(names).toHaveText(moved)
    await expect(card.getByRole('tab', { name: '师门' })).toHaveAttribute('aria-selected', 'true')
    await expect(card).not.toHaveAttribute('data-dnd-dragging', /.*/)
    await card.getByRole('button', { name: '编辑', exact: true }).click({ delay: 380 })
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toBeHidden()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize(minimumViewport)
    await openRoster(page)
    await expect(names).toHaveText(moved)
    await handle.press('Space')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Escape')
    await expect(handle).toBeFocused()
    await expect(names).toHaveText(moved)
    await handle.press('Space')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Space')
    await expect(names).toHaveText(order)
    await expect(handle).toBeFocused()
    expect(records.map((p) => p.revision)).toEqual([1, 1, 1])
    records.splice(1, 1)
    records.push({ ...records[0], draft: { ...records[0].draft, id: 'new', name: '溪水' } })
    await openRoster(page)
    await expect(names).toHaveText(['溪水', '青竹', '云松'])
})

test('the roster shows a shared read error and can retry without leaving the page', async ({ page }) => {
    await mockCharacters(page, [], undefined, 1)
    const section = await openRoster(page)
    const notice = section.getByRole('alert')
    await expect(notice).toContainText('无法读取角色档案。')
    const add = section.getByRole('button', { name: '角色', exact: true })
    await expect(add).toBeDisabled()
    await notice.getByRole('button', { name: '重试' }).press('Enter')
    await expect(notice).toBeHidden()
    await expect(section.getByRole('status').getByText('暂无角色', { exact: true })).toBeVisible()
    await expect(add).toBeEnabled()
})

test('character editing fills the draft from text and saves versioned records in a narrow keyboard flow', async ({
    page,
}) => {
    const records: CharacterProfile[] = []
    await mockCharacters(page, records)
    await page.setViewportSize(minimumViewport)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const section = await openRoster(page)
    await expect(section.getByText('暂无角色')).toBeVisible()
    await section.getByRole('button', { name: '角色', exact: true }).press('Enter')
    const editor = page.getByRole('dialog', { name: '添加角色档案' })
    const name = editor.getByRole('textbox', { name: '角色名称', exact: true })
    await expect(name).toBeFocused()
    await editor.getByText('识别原文', { exact: true }).press('Enter')
    await editor.getByLabel('角色截图识别原文').fill('名称：甲\n昵称：乙\n等级：175')
    await editor.getByRole('button', { name: '填入草稿' }).click()
    await expect(editor.getByRole('status')).toContainText('未匹配到唯一')
    await editor.getByLabel('角色截图识别原文').fill('名 称 ： 少 侠\n等 级 ： 175')
    await editor.getByRole('button', { name: '填入草稿' }).click()
    expect(records).toHaveLength(0)
    await expect(name).toHaveValue('少侠')
    await editor.getByLabel('速度', { exact: true }).fill('123')
    await editor.getByRole('tab', { name: '装备', exact: true }).click()
    await editor.getByRole('button', { name: '录入戒指' }).click()
    await editor.getByLabel('装备名称 1').fill('合成灵饰')
    await editor.getByLabel('装备等级 1').fill('100')
    await editor.getByRole('tab', { name: '召唤兽', exact: true }).click()
    await editor.getByRole('button', { name: '添加召唤兽' }).click()
    await editor.getByLabel('召唤兽名称 1').fill('合成召唤兽')
    await editor.getByLabel('召唤兽等级 1').fill('180')
    await editor.getByText('更多信息', { exact: true }).click()
    await editor.getByLabel('召唤兽头像 1').selectOption('pet-12071')
    await editor.getByLabel('召唤兽详情 1').fill('成长：1.250')
    await editor.getByLabel('召唤兽技能 1').fill('必杀、连击，必杀、欣欣向荣、泡泡相伴（法）')
    await editor.getByRole('button', { name: '保存角色档案' }).click()
    await expect(editor).not.toBeVisible()
    await expect(section.getByRole('region', { name: '少侠的角色档案' })).toContainText('175 级')
    expect(records[0].draft).toMatchObject({
        name: '少侠',
        level: 175,
        metrics: [{ name: '速度', value: 123 }],
        equipment: [{ name: '合成灵饰', slot: 'ring', level: 100 }],
        pets: [
            {
                name: '合成召唤兽',
                details: '成长：1.250',
                portrait: 'pet-12071',
                level: 180,
                skills: ['必杀', '连击', '欣欣向荣', '泡泡相伴（法）'],
            },
        ],
    })
    const profile = section.getByRole('region', { name: '少侠的角色档案' })
    const more = profile.getByRole('button', { name: '更多操作' })
    await expect(profile.getByRole('tabpanel')).toContainText('123')
    await profile.getByRole('tab', { name: '装备', exact: true }).click()
    const gear = profile.getByRole('list', { name: '装备部位' })
    await expect(gear.getByRole('listitem')).toHaveCount(13)
    await expect(gear.getByLabel('装备摘要')).toContainText('宝石')
    const jade = gear.getByRole('button', { name: '录入玉魄·阳' })
    await jade.press('Enter')
    await expect(page.getByRole('dialog', { name: /修改角色 ·/ }).getByLabel('部位 2', { exact: true })).toHaveValue(
        'jade-yang',
    )
    await page.keyboard.press('Escape')
    await expect(jade).toBeFocused()
    const ring = gear.getByRole('button', { name: '修改戒指：合成灵饰' })
    await expect(ring.locator('img')).toHaveAttribute('src', /lingshi\//)
    await expect
        .poll(() => ring.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBeGreaterThan(0)
    await ring.press('Enter')
    const itemEditor = page.getByRole('dialog', { name: /修改角色 ·/ })
    await expect(itemEditor.getByLabel('装备名称 1')).toBeFocused()
    await expect(itemEditor.getByLabel('装备等级 1')).toHaveValue('100')
    await page.keyboard.press('Escape')
    await expect(ring).toBeFocused()
    await profile.getByRole('tab', { name: '装备', exact: true }).press('ArrowRight')
    await expect(profile.getByRole('tab', { name: '召唤兽', exact: true })).toBeFocused()
    await expect(profile.getByRole('img', { name: '必杀' })).toHaveAttribute('src', /pet-basic\//)
    const pet = profile.getByRole('button', { name: '修改召唤兽：合成召唤兽' })
    for (const [image, path] of [
        [pet.locator('.pet-portrait img'), '/pet-portrait/pet-12071.png'],
        [profile.getByRole('img', { name: '欣欣向荣', exact: true }), '/pet-special/pet-special-449.png'],
        [profile.getByRole('img', { name: '泡泡相伴（法）', exact: true }), '/pet-special/pet-special-489.png'],
    ] as const) {
        await expect(image).toHaveAttribute('src', `/game/icons${path}`)
        await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
    }
    await expect(pet.getByText('1.250')).toBeVisible()
    await expect(pet.getByText('1.250')).toHaveCSS('font-weight', '400')
    await profile.getByRole('tab', { name: '属性', exact: true }).click()
    await chooseProfileAction(section, '分享档案')
    const share = page.getByRole('dialog', { name: '分享角色档案' })
    await expect(share.getByRole('checkbox', { name: '在图片中显示服务器' })).not.toBeChecked()
    const download = page.waitForEvent('download')
    await share.getByRole('button', { name: '下载 PNG' }).click()
    expect((await download).suggestedFilename()).toBe('aye-character.png')
    await share.press('Escape')
    await expect(more).toBeFocused()
    await section.getByRole('button', { name: '编辑', exact: true }).press('Enter')
    const edit = page.getByRole('dialog', { name: /修改角色 ·/ })
    await edit.getByLabel('等级（可留空）').fill('')
    await edit.getByRole('button', { name: '保存角色档案' }).click()
    await expect(section.getByRole('region', { name: '少侠的角色档案' })).toContainText('等级未录')
    await more.press('ArrowDown')
    const historyAction = profile.getByRole('group', { name: '更多操作' }).getByRole('button', { name: '成长记录' })
    await expect(historyAction).toBeFocused()
    await historyAction.press('Escape')
    await expect(more).toBeFocused()
    await expect(more).toHaveAttribute('aria-expanded', 'false')
    await more.press('Enter')
    await historyAction.press('Enter')
    const history = page.getByRole('dialog', { name: '成长记录' })
    await history.getByText(/第 1 版/).click()
    await expect(history.getByText('少侠 · 175 级')).toBeVisible()
    expect(await history.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    await history.press('Escape')
    await expect(more).toBeFocused()
})

test('character avatars use school emblems and recover from missing icons when the school changes', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.route('**/game/icons/school/school-longgong.png', (route) => route.abort())
    await mockCharacters(
        page,
        ['龙宫', ' 凌波城 ', '未知门派', ''].map((school, index) => ({
            draft: {
                id: `p${index}`,
                name: `清溪${index}`,
                server: '',
                school,
                level: 130,
                metrics: [],
                equipment: [],
                pets: [],
            },
            revision: 1,
            savedAt: '2026-12-14T10:00:00Z',
        })),
    )
    const section = await openRoster(page)
    const avatars = section.locator('.character-head .avatar')
    await expect(avatars).toHaveText(['清', '', '清', '清'])
    await expect(avatars.nth(1).locator('img')).toHaveAttribute('src', '/game/icons/school/school-lingbocheng.png')

    const edit = section.getByRole('button', { name: '编辑', exact: true }).first()
    await edit.press('Enter')
    const editor = page.getByRole('dialog', { name: /修改角色 ·/ })
    await editor.getByLabel('门派', { exact: true }).selectOption('大唐官府')
    await editor.getByRole('button', { name: '保存角色档案' }).click()
    await expect(edit).toBeFocused()
    const image = avatars.first().locator('img')
    await expect(image).toHaveAttribute('src', '/game/icons/school/school-datang.png')
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
})

test('character cards fit standard attributes, align tabs and scroll extra records independently', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const extraRecords = Array.from({ length: 25 }, (_, index) => ({
        group: 'attributes' as const,
        name: `记录${index + 1}`,
        value: index,
        custom: true,
    }))
    await mockCharacters(
        page,
        ['紫禁城', '长安城', '长安城'].map((server, i) => ({
            draft: {
                id: `p${i}`,
                name: '清溪',
                server,
                school: '大唐官府',
                level: 109,
                metrics: [
                    { group: 'attributes', name: '速度', value: i },
                    { group: 'attributes', name: '人物经验', value: 987654321 },
                    { group: 'attributes', name: '升级所需经验', value: 123456789 },
                    ...(i === 2 ? extraRecords : []),
                ],
                equipment: [],
                pets: [],
            },
            revision: 1,
            savedAt: '2026-12-14T10:00:00Z',
        })),
    )
    const section = await openRoster(page)
    const cards = section.locator('.character-card')
    const first = section.getByRole('region', { name: '清溪 · 紫禁城的角色档案' })
    const second = section.getByRole('region', { name: '清溪 · 长安城 · p1的角色档案' })
    const third = section.getByRole('region', { name: '清溪 · 长安城 · p2的角色档案' })
    await expect(cards).toHaveCount(3)
    await expect(first).toContainClass('is-raised')
    await expect(second.getByRole('button', { name: '编辑', exact: true })).toBeVisible()
    await expect(first.getByRole('tab', { name: '属性' })).toHaveAttribute('aria-selected', 'true')
    const experience = first.getByRole('button', { name: /人物经验/ })
    await expect(experience.locator('.amounts')).toHaveText(/98765万\s*\/\s*12345万/)
    await experience.locator('.amounts').hover()
    await expect(page.getByRole('tooltip')).toContainText('987654321 / 123456789')
    await experience.press('Enter')
    const quick = page.getByRole('dialog', { name: '快速修改 · 人物经验' })
    await expect(quick.getByLabel('当前经验')).toHaveValue('987654321')
    await quick.press('Escape')
    await expect(experience).toBeFocused()

    for (const viewport of [{ width: 1800, height: 900 }, minimumViewport]) {
        await page.setViewportSize(viewport)
        await expect.poll(() => section.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
        await expect
            .poll(() =>
                cards.evaluateAll((elements) =>
                    elements.every((el) => {
                        const { width, height } = el.getBoundingClientRect()
                        return width > 0 && width <= 376 && height === 640
                    }),
                ),
            )
            .toBe(true)
        const panel = first.getByRole('tabpanel')
        expect(
            await panel.evaluate((el) => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth),
        ).toBe(true)
        const tabs = (await first.getByRole('tablist').boundingBox())!
        const metrics = (await panel.locator('.metrics').boundingBox())!
        expect(tabs.x).toBeCloseTo(metrics.x)
        expect(tabs.width).toBeCloseTo(metrics.width)
        const centers = await experience.locator('.heading, .track, .amounts').evaluateAll((parts) =>
            parts.map((part) => {
                const { y, height } = part.getBoundingClientRect()
                return y + height / 2
            }),
        )
        expect(centers).toHaveLength(3)
        expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(1)
        await expect(experience.locator('.track')).toBeVisible()
    }

    const grid = section.locator('.character-grid')
    await expect(grid).toHaveCSS('scrollbar-width', 'none')
    await grid.evaluate((el) => {
        el.scrollTop = 0
    })
    await first.getByRole('button', { name: '修改气血，当前 未录入' }).hover()
    await page.mouse.wheel(0, 220)
    await expect.poll(() => grid.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    await first.getByRole('tab', { name: '属性' }).press('ArrowRight')
    await expect(first.getByRole('tab', { name: '师门' })).toBeFocused()
    await second.getByRole('tab', { name: '辅助' }).click()
    await expect(first.getByRole('tab', { name: '师门' })).toHaveAttribute('aria-selected', 'true')
    await expect(second.getByRole('tab', { name: '辅助' })).toHaveAttribute('aria-selected', 'true')
    await expect(third.getByRole('tab', { name: '属性' })).toHaveAttribute('aria-selected', 'true')

    const edit = second.getByRole('button', { name: '编辑', exact: true })
    await edit.click()
    const editor = page.getByRole('dialog', { name: /修改角色 ·/ })
    for (const pane of ['属性', '师门', '辅助', '修炼']) {
        await editor.getByRole('tab', { name: pane, exact: true }).click()
        await expect(editor.getByRole('button', { name: '添加养成项目' })).toHaveCount(0)
    }
    await editor.getByRole('tab', { name: '辅助', exact: true }).click()
    await expect(editor.getByRole('tab', { name: '辅助' })).toHaveAttribute('aria-selected', 'true')
    await expect(editor.getByRole('tablist')).toHaveCSS('flex-wrap', 'nowrap')
    await editor.getByRole('tab', { name: '属性' }).click()
    expect(await editor.locator('.experience').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    const scrollbar = await editor.locator('.draft-card').evaluate((el) => ({
        scrollable: el.scrollHeight > el.clientHeight,
        style: getComputedStyle(el).scrollbarWidth,
        display: getComputedStyle(el, '::-webkit-scrollbar').display,
    }))
    expect(scrollbar.scrollable).toBe(true)
    expect(scrollbar.style).toBe('none')
    expect(scrollbar.display).toBe('none')
    await editor.locator('.draft-card').evaluate((el) => {
        el.scrollTop = el.scrollHeight
    })
    await expect.poll(() => editor.locator('.draft-card').evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    await editor.press('Escape')
    await expect(edit).toBeFocused()
    const thirdTabs = third.getByRole('tablist')
    const tabOffset = await thirdTabs.evaluate(
        (el) => el.getBoundingClientRect().top - el.closest('.character-card')!.getBoundingClientRect().top,
    )
    const body = third.getByRole('tabpanel')
    await expect(body.getByRole('button', { name: '修改记录1，当前 0', exact: true })).toContainText('0')
    await expect(body.getByRole('button', { name: '修改气血，当前 未录入', exact: true })).toContainText('—')
    await body.press('End')
    await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    expect(
        await thirdTabs.evaluate(
            (el) => el.getBoundingClientRect().top - el.closest('.character-card')!.getBoundingClientRect().top,
        ),
    ).toBe(tabOffset)
    await third.getByRole('tab', { name: '师门' }).click()
    expect(await page.evaluate(() => localStorage.getItem('aye.fantasy.selectedCharacter'))).toBe('p2')
    await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBe(0)
    expect(
        await thirdTabs.evaluate(
            (el) => el.getBoundingClientRect().top - el.closest('.character-card')!.getBoundingClientRect().top,
        ),
    ).toBe(tabOffset)
    await openRoster(page)
    await expect(thirdTabs).toBeInViewport()
})

test('skills use two columns and the active editor keeps assist groups, zeros and custom records', async ({ page }) => {
    const records: CharacterProfile[] = [
        {
            revision: 1,
            savedAt: '2026-12-14T00:00:00Z',
            draft: {
                id: 'skills',
                name: '清溪',
                server: '长安城',
                school: '五庄观',
                level: 109,
                pets: [],
                equipment: [],
                metrics: [
                    { group: 'life-skills', name: '强身术', value: 90 },
                    { group: 'life-skills', name: '打造技巧', value: 10 },
                    { group: 'story-skills', name: '打坐', value: 1 },
                    { group: 'life-skills', name: '旧技能', value: 39 },
                ],
            },
        },
    ]
    await mockCharacters(page, records)
    await page.setViewportSize(minimumViewport)
    const section = await openRoster(page)
    for (const name of ['师门', '辅助']) {
        await section.getByRole('tab', { name }).click()
        const rows = section.locator('.reading')
        const first = (await rows.first().boundingBox())!
        const second = (await rows.nth(1).boundingBox())!
        expect(first.y).toBe(second.y)
        expect(first.x).toBeLessThan(second.x)
    }
    await section.getByRole('button', { name: '编辑', exact: true }).click()
    const editor = page.getByRole('dialog')
    await expect(editor.locator('.character-head')).toContainText('五庄观')
    await editor.getByLabel('强身术', { exact: true }).fill('0')
    await editor.getByLabel('打造技巧', { exact: true }).fill('')
    await editor.getByRole('button', { name: '移除打坐' }).click()
    const add = editor.getByRole('button', { name: '新增剧情技能' })
    await expect(add).toBeFocused()
    await add.press('Enter')
    const select = editor.getByLabel('剧情技能名称 1')
    await expect(select).toBeFocused()
    await select.selectOption('变化之术')
    await editor.getByLabel('变化之术', { exact: true }).fill('3')
    await editor.getByRole('button', { name: '新增生活技能' }).click()
    await expect(editor.getByLabel('生活技能名称 3').locator('option[value="强身术"]')).toHaveCount(0)
    await editor.getByRole('button', { name: '保存角色档案' }).click()
    await expect(editor).toBeHidden()
    expect(records[0].draft.metrics).toEqual([
        { group: 'life-skills', name: '强身术', value: 0 },
        { group: 'life-skills', name: '旧技能', value: 39 },
        { group: 'story-skills', name: '变化之术', value: 3 },
    ])
})

test('quick editing, hover previews and asset switching keep a single draft until save', async ({ page }) => {
    const records: CharacterProfile[] = [
        {
            draft: {
                id: 'p',
                name: '清溪',
                school: '大唐官府',
                server: '',
                level: 109,
                metrics: [{ group: 'attributes', name: '速度', value: 0 }],
                pets: [],
                equipment: [{ name: '金麟绕', slot: 'ring', details: '防御:+25\n备注：保留\n防御：+5' }],
            },
            revision: 1,
            savedAt: '2026-12-14T10:00:00Z',
        },
    ]
    await mockCharacters(page, records)
    const section = await openRoster(page)
    const speed = section.getByRole('button', { name: '修改速度，当前 0' })
    await speed.press('Enter')
    const quick = page.getByRole('dialog', { name: '快速修改 · 速度' })
    await expect(quick.getByLabel('速度', { exact: true })).toBeFocused()
    await expect(quick.getByRole('button', { name: '减少 1' })).toBeDisabled()
    await quick.getByRole('button', { name: '增加 1' }).click()
    await quick.getByRole('button', { name: '保存' }).click()
    await expect(section.getByRole('button', { name: '修改速度，当前 1' })).toBeFocused()
    await section.getByRole('tab', { name: '装备' }).click()
    const ring = section.getByRole('button', { name: '修改戒指：金麟绕' })
    await ring.hover()
    await expect(page.getByRole('tooltip')).toContainText('备注：保留')
    await ring.click()
    const dialog = page.getByRole('dialog', { name: /修改角色 ·/ })
    await expect(dialog.getByRole('tab', { name: '装备' })).toHaveAttribute('aria-selected', 'true')
    const left = (await dialog.locator('.paste-area').boundingBox())!
    const right = (await dialog.locator('.draft-card').boundingBox())!
    expect(left.x + left.width).toBeLessThan(right.x)
    await dialog.locator('[data-section="base"]').getByLabel('防御', { exact: true }).fill('+30')
    await dialog.getByRole('button', { name: '录入项链' }).click()
    await dialog.getByLabel('装备名称 2').fill('云链')
    await dialog.getByLabel('灵力', { exact: true }).fill('+20')
    await dialog.getByRole('button', { name: '金麟绕', exact: true }).click()
    await expect(dialog.getByLabel('装备详情 1')).toHaveValue('防御:+30\n备注：保留\n防御：+5')
    expect(records[0].draft.equipment).toHaveLength(1)
    await dialog.getByRole('button', { name: '保存角色档案' }).click()
    await expect(dialog).toBeHidden()
    await expect(ring).toBeFocused()
    expect(records[0].draft.equipment[1]).toMatchObject({ name: '云链', slot: 'necklace', details: '灵力：+20' })
})

test('card and editor keep only equipped slots without affecting duplicate pets or old snapshots', async ({ page }) => {
    const records: CharacterProfile[] = ['青竹', '清溪'].map((name, i) => ({
        draft: {
            id: `p${i}`,
            name,
            school: '',
            server: '',
            level: 109,
            metrics: [],
            equipment: [90, 100].map((level) => ({ slot: 'ring', name: '金麟绕', level, details: '精炼：4\n' })),
            pets: [105, 110].map((level) => ({ name: '青鸟', level, details: '' })),
        },
        revision: 1,
        savedAt: '2026-12-14T00:00:00Z',
    }))
    await mockCharacters(page, records)
    const section = await openRoster(page)
    const card = section.getByRole('region', { name: '清溪的角色档案' })
    const editor = page.getByRole('dialog', { name: /修改角色 ·/ })
    await card.getByRole('tab', { name: '装备' }).click()
    const ring = card.getByRole('button', { name: '修改戒指：金麟绕' })
    await expect(card.getByText('其他装备')).toHaveCount(0)
    await expect(card.getByRole('button', { name: /金麟绕/ })).toHaveCount(1)
    await ring.click()
    await expect(editor.locator('.tiles button')).toHaveCount(12)
    await expect(editor.getByRole('button', { name: '金麟绕' })).toHaveCount(1)
    await expect(editor.getByLabel('装备名称 1')).toBeFocused()
    await expect(editor.getByLabel('装备等级 1')).toHaveValue('100')
    await editor.getByRole('button', { name: '移除装备 1' }).click()
    await expect(editor.getByRole('button', { name: '录入戒指' })).toBeVisible()
    await editor.press('Escape')
    await expect(ring).toBeFocused()

    await card.getByRole('tab', { name: '召唤兽' }).click()
    const pet = card.getByRole('button', { name: '修改召唤兽：青鸟' }).nth(1)
    await pet.press('Enter')
    await expect(editor.getByRole('tab', { name: '召唤兽' })).toHaveAttribute('aria-selected', 'true')
    await expect(editor.getByLabel('召唤兽名称 2')).toBeFocused()
    await expect(editor.getByLabel('召唤兽等级 2')).toHaveValue('110')
    await editor.getByLabel('召唤兽等级 2').fill('115')
    await editor.getByRole('button', { name: '保存角色档案' }).click()
    await expect(pet).toBeFocused()
    expect(records[0].draft).toMatchObject({
        id: 'p1',
        pets: [{ level: 105 }, { level: 115 }],
        equipment: [{ level: 90 }, { level: 100 }],
    })
    expect(records[0].draft.equipment).toEqual(records[2].draft.equipment)
    await card.getByRole('tab', { name: '装备' }).click()
    await ring.click()
    await editor.getByLabel('装备等级 1').fill('120')
    await editor.getByRole('button', { name: '保存角色档案' }).click()
    await expect(editor).toBeHidden()
    expect(records).toHaveLength(4)
    expect(records[0].draft.equipment).toMatchObject([{ level: 120 }])
    expect(records[1].draft.equipment).toMatchObject([{ level: 90 }, { level: 100 }])
})

test('asset editor keeps the group controls pinned, edits individual legacy rows and imports stock into the draft', async ({
    page,
}) => {
    const details = [
        '类别：头盔',
        '属性：[{"label":"防御","value":"+80"},{"label":"防御","value":"+16","group":"gem","gain":true}]',
        '特殊：[{"label":"套装","value":"碎星诀","tone":"seal"}]',
        '状态：[{"label":"锻炼等级","value":"6"},{"label":"耐久度","value":"633"}]',
        '备注：保留',
    ].join('\n')
    const records: CharacterProfile[] = [
        {
            revision: 1,
            savedAt: '2026-12-14T00:00:00Z',
            draft: {
                id: 'assets',
                name: '听雨',
                school: '',
                server: '',
                level: 109,
                metrics: [],
                equipment: [{ slot: 'helmet', name: '水晶帽', level: 60, details }],
                pets: [
                    {
                        name: '青鸟',
                        level: 139,
                        details: '属性：[{"label":"气血","value":"300/2895"}]\n参战等级：95\n攻击资质：1480',
                    },
                ],
            },
        },
    ]
    await mockCharacters(page, records)
    const section = await openRoster(page)
    await section.getByRole('tab', { name: '装备' }).click()
    await section.getByRole('button', { name: '修改头：水晶帽' }).click()
    const editor = page.getByRole('dialog', { name: '修改角色 · 听雨' })
    await expect(editor.getByText('装备 1 / 12')).toBeVisible()
    await expect(editor.getByLabel('类型', { exact: true })).toHaveValue('头盔')
    await expect(editor.getByLabel('锻炼等级', { exact: true })).toHaveValue('6')
    const gem = editor.locator('[data-section="gem"]')
    await gem.getByLabel('防御', { exact: true }).fill('+20')
    await editor.getByLabel('套装', { exact: true }).fill('碎星诀 · 改')
    await editor.getByRole('button', { name: '移除耐久度行' }).click()
    await page.setViewportSize(minimumViewport)
    const add = editor.getByRole('button', { name: '添加宝石行' })
    const position = await add.boundingBox()
    await add.click()
    await expect(gem.getByLabel('伤害', { exact: true })).toBeFocused()
    await gem.getByLabel('宝石属性名').last().selectOption('命中')
    await gem.getByLabel('命中', { exact: true }).fill('+150')
    await editor.getByLabel('备注', { exact: true }).fill('保留备注')
    expect(await add.boundingBox()).toEqual(position)
    expect(await editor.locator('.asset-scroll').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await editor.getByRole('button', { name: '仓库' }).click()
    await page
        .getByRole('dialog', { name: '仓库' })
        .getByRole('button', { name: /金麟绕/ })
        .click()
    await expect(editor.getByLabel('装备名称 2')).toHaveValue('金麟绕')
    await expect(editor.getByLabel('装备等级 2')).toHaveValue('100')
    await editor.getByRole('tab', { name: '召唤兽' }).click()
    await expect(editor.getByLabel('参战等级')).toHaveValue('95')
    await expect(editor.getByLabel('气血', { exact: true })).toHaveValue('2895')
    await editor.getByLabel('气血', { exact: true }).fill('2900')
    await editor.getByLabel('参战等级').fill('100')
    await editor.getByLabel('攻击资质').fill('1490')
    expect(records).toHaveLength(1)
    await editor.getByRole('button', { name: '保存角色档案' }).click()
    await expect(editor).toBeHidden()
    const saved = records[0].draft
    expect(saved.equipment[1]).toMatchObject({ name: '金麟绕', slot: 'ring', level: 100 })
    expect(saved.equipment[0].details).toContain(
        '{"label":"防御","value":"+80"},{"label":"防御","value":"+20","group":"gem","gain":true}',
    )
    expect(saved.equipment[0].details).toContain('{"label":"命中","group":"gem","value":"+150"}')
    expect(saved.equipment[0].details).toContain('特殊：[{"label":"套装","value":"碎星诀 · 改","tone":"seal"}]')
    expect(saved.equipment[0].details).toContain('状态：[{"label":"锻炼等级","value":"6"}]\n备注：保留备注')
    expect(saved.pets[0].details).toBe('属性：[{"label":"气血","value":"2900"}]\n参战等级：100\n攻击资质：1490')
    expect(records[1].draft.equipment[0].details).toBe(details)
})

test('equipment overview aligns six levels per row and separates skills from suit counts in narrow cards', async ({
    page,
}) => {
    await mockCharacters(page, [
        {
            revision: 1,
            savedAt: '2026-12-14T00:00:00Z',
            draft: {
                id: 'summary',
                name: '青竹',
                school: '',
                server: '',
                level: 130,
                metrics: [],
                pets: [],
                equipment: [
                    { slot: 'helmet', name: '黑魔冠', details: '锻炼：15\n特技：起死回生\n套装：变身术之夜罗刹' },
                    { slot: 'necklace', name: '疾风之铃', details: '锻炼：5\n特技：四海升平\n套装：变身术之夜罗刹' },
                    { slot: 'weapon', name: '飞龙在天', details: '锻炼：4\n特技：水清诀\n套装：变身术之夜罗刹' },
                    { slot: 'belt', name: '兽王腰带', details: '锻炼：6\n特效：愤怒\n特效：简易\n特效：愤怒' },
                    { slot: 'earring', name: '明月珰', details: '精炼：10' },
                    { slot: 'jade-yang', name: '上古玉魄·阳', details: '灵尘等级：0' },
                ],
            },
        },
    ])
    await page.setViewportSize(minimumViewport)
    const section = await openRoster(page)
    await section.getByRole('tab', { name: '装备' }).click()
    const brief = section.getByRole('group', { name: '装备摘要' })
    await expect(brief.locator('dt')).toHaveText(['特技', '特效', '套装', '宝石', '灵饰', '玉魄'])
    await expect(brief.locator('.gear-effects dd').first().locator('span')).toHaveText([
        '起死回生',
        '四海升平',
        '水清诀',
    ])
    await expect(brief.locator('.gear-effects dd').nth(1).locator('span')).toHaveText(['愤怒', '简易'])
    await expect(brief).toContainText('变身术之夜罗刹×3')
    const levels = brief.locator('.gear-level')
    await expect(levels).toHaveText([
        '头15',
        '项5',
        '武4',
        '衣—',
        '带6',
        '鞋—',
        '戒—',
        '耳10',
        '配—',
        '手—',
        '阴—',
        '阳0',
    ])
    const positions = await levels.evaluateAll((items) =>
        items.map((item) => Math.round(item.getBoundingClientRect().x)),
    )
    expect(positions.slice(0, 6)).toEqual(positions.slice(6))
    expect(await brief.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
})

test('jade fields and equipment summaries round trip full labels without blank duplicates', async ({ page }) => {
    const records: CharacterProfile[] = [
        {
            revision: 1,
            savedAt: '2026-12-14T00:00:00Z',
            draft: {
                id: 'gear',
                name: '听雨',
                school: '',
                server: '',
                level: 109,
                metrics: [],
                pets: [],
                equipment: [
                    { slot: 'helmet', name: '水晶帽', details: '锻炼等级：6' },
                    { slot: 'ring', name: '芙蓉戒', details: '精炼等级：5' },
                ],
            },
        },
    ]
    await mockCharacters(page, records)
    const section = await openRoster(page)
    await section.getByRole('tab', { name: '装备' }).click()
    const brief = section.getByLabel('装备摘要')
    await expect(brief).toContainText('头6')
    await expect(brief).toContainText('戒5')
    await section.getByRole('button', { name: '录入玉魄·阳' }).click()
    const editor = page.getByRole('dialog')
    await editor.getByRole('button', { name: '水晶帽' }).click()
    await editor.getByRole('button', { name: '录入玉魄·阴' }).click()
    await editor.getByLabel('装备名称 3').fill('玉魄')
    await expect(editor.locator('[data-section="base"] button[aria-label]')).toHaveCount(0)
    await editor.getByLabel('奇袭法术', { exact: true }).fill('测试法术')
    await editor.getByText('更多信息', { exact: true }).click()
    const raw = editor.getByLabel('装备详情 3')
    await raw.fill((await raw.inputValue()) + '\n灵尘等级：8')
    await editor.getByRole('button', { name: '保存角色档案' }).click()
    await expect(editor).toBeHidden()
    expect(records[0].draft.equipment).toHaveLength(3)
    await expect(brief).toContainText('阴8')
    await section.getByRole('button', { name: '修改玉魄·阴：玉魄' }).click()
    await expect(editor.getByLabel('奇袭法术', { exact: true })).toHaveValue('测试法术')
})

test('pet hover groups mixed attributes, points and aptitudes into ordered columns', async ({ page }, info) => {
    const details = [
        '攻击资质：1454',
        '防御资质：1291',
        '参战等级：95',
        '体力资质：3369',
        '攻击：2024',
        '耐力：106',
        '加点：[{"label":"体质","value":"325"},{"label":"力量","value":"475"}]',
        '寿命：120',
        '经验：8745/25000',
        '属性：[{"label":"魔法","value":"810 ／ 1200"},{"label":"忠诚度","value":"95"}]',
        '资质：[{"label":"速度","value":"1255"}]',
        '气血：1600',
        '气血上限：3900',
        '成长：1.254',
        '潜能：0',
        '备注：任务宠',
        '自定义说明',
    ].join('\n')
    await mockCharacters(page, [
        {
            revision: 1,
            savedAt: '2026-12-19T00:00:00Z',
            draft: {
                id: 'pet',
                name: '青竹',
                server: '',
                school: '',
                level: 140,
                metrics: [],
                equipment: [],
                pets: [{ name: '余晖', level: 139, skills: ['吸血', '连击', '必杀', '偷袭'], details }],
            },
        },
    ])
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const section = await openRoster(page)
    await section.getByRole('tab', { name: '召唤兽' }).click()
    const pet = section.getByRole('button', { name: '修改召唤兽：余晖' })
    const tip = page.getByRole('tooltip')
    const columns = tip.locator('.pet-columns > div')
    for (const viewport of [{ width: 1300, height: 900 }, minimumViewport]) {
        await page.setViewportSize(viewport)
        await pet.hover()
        await expect(columns.locator('small')).toHaveText(['属性', '加点', '资质'])
        await expect(columns.nth(0).locator('dt')).toHaveText(['气血', '魔法', '攻击'])
        await expect(columns.nth(0).locator('dd')).toHaveText(['3900', '1200', '2024'])
        await expect(columns.nth(1).locator('dt')).toHaveText(['体质', '力量', '耐力', '潜能'])
        await expect(columns.nth(1).locator('dd')).toHaveText(['325', '475', '106', '0'])
        await expect(columns.nth(2).locator('dt')).toHaveText(['攻击资质', '防御资质', '体力资质', '速度资质', '成长'])
        await expect(tip.locator('.pet-status dt')).toHaveText(['等级', '参战等级', '寿命'])
        await expect(tip.locator('.pet-status dd')).toHaveText(['139', '95', '120'])
        await expect(tip.locator('.fantasy-pet-preview p')).toHaveText(['备注：任务宠', '自定义说明'])
        await expect(tip).not.toContainText(/经验|8745|忠诚/)
        await expect(tip.locator('.skills img').first()).toHaveCSS('width', '30px')
        await page.screenshot({ path: info.outputPath('profile-pet-' + viewport.width + '.png') })
        await expect(tip).toBeInViewport({ ratio: 1 })
        expect(
            await columns.evaluateAll((cols) =>
                cols.every(
                    (col, i) =>
                        col.getBoundingClientRect().top === cols[0].getBoundingClientRect().top &&
                        (!i || col.getBoundingClientRect().left > cols[i - 1].getBoundingClientRect().right) &&
                        col.scrollWidth <= col.clientWidth,
                ),
            ),
        ).toBe(true)
        await page.mouse.move(0, 0)
        await expect(tip).toBeHidden()
    }
})

test('profile hides unrecorded assists, shows maximum pet HP and MP and groups equipment on hover and focus', async ({
    page,
}) => {
    await mockCharacters(page, [
        {
            revision: 1,
            savedAt: '2026-12-14T00:00:00Z',
            draft: {
                id: 'stats',
                name: '青竹',
                school: '大唐官府',
                server: '',
                level: 130,
                metrics: [{ group: 'life-skills', name: '强身术', value: 0 }],
                pets: [
                    {
                        name: '青鸟',
                        level: 110,
                        skills: ['必杀', '连击'],
                        details: '气血：1200/2500/3500\n魔法：150/300\n忠诚：89\n成长：1.253',
                    },
                ],
                equipment: [
                    {
                        slot: 'armor',
                        name: '蝉翼金丝甲',
                        level: 130,
                        details:
                            '耐久度：142\n防御：+229\n力量：+28\n敏捷：+12\n锻炼：4\n镶嵌宝石：光芒石\n特技：罗汉金钟\n特效：易修理\n套装效果：变身术之夜罗刹\n开运孔数：1孔/5孔',
                    },
                    {
                        slot: 'bracelet',
                        name: '墨影扣',
                        level: 100,
                        details: '抵抗封印等级：+23\n防御：+21 [+24]\n防御：+10 [+12]\n精炼：3',
                    },
                ],
            },
        },
    ])
    await page.setViewportSize(minimumViewport)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const section = await openRoster(page)
    const panel = section.getByRole('tabpanel')
    await expect(panel.getByText('资源', { exact: true })).toHaveCSS('font-weight', '400')
    expect(
        await panel
            .locator('h3')
            .first()
            .evaluate((el) => getComputedStyle(el, '::after').content),
    ).toBe('none')
    await section.getByRole('tab', { name: '辅助' }).click()
    await expect(panel.getByRole('button')).toHaveCount(1)
    await expect(panel.getByRole('button', { name: '修改强身术，当前 0' })).toBeVisible()
    await expect(panel.getByText('剧情技能')).toHaveCount(0)
    await section.getByRole('tab', { name: '召唤兽' }).click()
    const pet = panel.getByRole('button', { name: '修改召唤兽：青鸟' })
    await expect(pet.getByText('3500', { exact: true })).toBeVisible()
    await expect(pet).toHaveCSS('border-top-width', '0px')
    const restingSurface = await pet.evaluate((element) => ({
        background: getComputedStyle(element).backgroundColor,
        shadow: getComputedStyle(element).boxShadow,
    }))
    expect(restingSurface.background).not.toBe('rgba(0, 0, 0, 0)')
    const petPreview = page.getByRole('tooltip')
    await pet.hover()
    const hoverSurface = await pet.evaluate((element) => ({
        background: getComputedStyle(element).backgroundColor,
        shadow: getComputedStyle(element).boxShadow,
    }))
    expect(hoverSurface.background).not.toBe(restingSurface.background)
    expect(hoverSurface.shadow).not.toBe(restingSurface.shadow)
    await expect(petPreview).toContainText('青鸟')
    await expect(petPreview.locator('.pet-status dd')).toHaveText('110')
    await expect(petPreview.getByRole('listitem')).toHaveText(['必杀', '连击'])
    await expect(petPreview.locator('.pet-columns dt')).toHaveText(['气血', '魔法', '成长'])
    await expect(petPreview.locator('.pet-columns dd')).toHaveText(['3500', '300', '1.253'])
    await page.mouse.move(0, 0)
    await expect(petPreview).toBeHidden()
    await page.keyboard.press('Tab')
    await pet.focus()
    await expect(petPreview).toBeVisible()
    await pet.press('Escape')
    await expect(petPreview).toBeHidden()
    await expect(pet).toBeFocused()
    await pet.click()
    const dialog = page.getByRole('dialog', { name: /修改角色 ·/ })
    await expect(dialog.getByLabel('召唤兽名称 1')).toBeFocused()
    await expect(dialog.getByLabel('气血', { exact: true })).toHaveValue('3500')
    await expect(dialog.getByLabel('魔法', { exact: true })).toHaveValue('300')
    await expect(dialog.getByLabel('忠诚')).toHaveCount(0)
    await dialog.getByText('更多信息', { exact: true }).click()
    await expect(dialog.getByLabel('召唤兽详情 1')).toHaveValue(/魔法：150\/300\n忠诚：89/)
    await dialog.press('Escape')
    await expect(pet).toBeFocused()
    await section.getByRole('tab', { name: '装备' }).click()
    const gear = panel.getByRole('button', { name: '修改衣服：蝉翼金丝甲' })
    const tip = page.getByRole('tooltip')
    await gear.hover()
    await expect(tip.locator('dt')).toHaveText([
        '基础',
        '附加',
        '特技',
        '特效',
        '套装效果',
        '锻炼',
        '镶嵌宝石',
        '开运孔数',
        '状态',
    ])
    await expect(tip.locator('.skill')).toContainText('罗汉金钟')
    await expect(tip.locator('.suit')).toContainText('变身术之夜罗刹')
    await expect(tip.locator('.status')).toContainText('142')
    const bounds = (await tip.boundingBox())!
    expect(bounds.x).toBeGreaterThanOrEqual(0)
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(minimumViewport.height)
    await gear.click()
    await expect(dialog.getByLabel('装备名称 1')).toHaveValue('蝉翼金丝甲')
    await expect(tip).toHaveCount(0)
    await dialog.press('Escape')
    const bracelet = panel.getByRole('button', { name: '修改手镯：墨影扣' })
    await bracelet.focus()
    await expect(tip.locator('.extra .item')).toHaveCount(2)
    await expect(tip.locator('small')).toHaveText(['[+24]', '[+12]'])
    await bracelet.press('Escape')
    await expect(tip).toHaveCount(0)
    await expect(bracelet).toBeFocused()
    await bracelet.press('Enter')
    await expect(dialog.getByRole('heading', { name: '精炼', exact: true })).toBeVisible()
    const bonus = dialog.getByLabel('防御强化值')
    await expect(bonus).toHaveCount(2)
    await bonus.nth(1).fill('+15')
    await expect(dialog.getByLabel('装备详情 2')).toHaveValue(
        '抵抗封印等级：+23\n防御：+21 [+24]\n防御：+10 [+15]\n精炼：3',
    )
    await dialog.getByRole('button', { name: '保存角色档案' }).click()
    await bracelet.hover()
    await expect(tip.locator('small')).toHaveText(['[+24]', '[+15]'])
})

test('individual profile cards keep identity across editing, cancellation and guarded deletion', async ({ page }) => {
    const records: CharacterProfile[] = ['紫禁城', '长安城', '长安城'].map((server, i) => ({
        draft: {
            id: `p${i}`,
            name: '清溪',
            server,
            school: '大唐官府',
            level: 175 - i,
            metrics: [{ group: 'attributes', name: '速度', value: 700 + i }],
            equipment: [],
            pets: [],
        },
        revision: 1,
        savedAt: '2026-12-14T10:00:00Z',
    }))
    const referenced = await mockCharacters(page, records)
    const section = await openRoster(page)
    const first = section.getByRole('region', { name: '清溪 · 紫禁城的角色档案' })
    const second = section.getByRole('region', { name: '清溪 · 长安城 · p1的角色档案' })
    await expect(section.locator('.character-card')).toHaveCount(3)
    await expect(section.getByRole('button', { name: /仓库|归档角色|恢复角色/ })).toHaveCount(0)
    const original = await second.elementHandle()
    await first.getByRole('tab', { name: '师门' }).click()
    await expect(second.getByRole('tab', { name: '属性' })).toHaveAttribute('aria-selected', 'true')
    expect(await original!.evaluate((el) => el.isConnected)).toBe(true)
    const editor = page.getByRole('dialog', { name: /修改角色 ·/ })
    const edit = second.getByRole('button', { name: '编辑', exact: true })
    await edit.press('Enter')
    await editor.getByLabel('角色名称', { exact: true }).fill('取消修改')
    await editor.getByRole('button', { name: '取消', exact: true }).click()
    await expect(edit).toBeFocused()
    await edit.click()
    await expect(editor.getByLabel('角色名称', { exact: true })).toHaveValue('清溪')
    const gameId = editor.getByLabel('游戏 ID')
    const save = editor.getByRole('button', { name: '保存角色档案' })
    for (const raw of ['000', '1e3', '123456789012345678901']) {
        await gameId.fill(raw)
        await save.click()
        await expect(editor.getByRole('alert')).toContainText('游戏 ID')
        await expect(gameId).toBeFocused()
    }
    expect(records).toHaveLength(3)
    await gameId.fill(' 0012345678901234567890 ')
    await editor.getByLabel('帮派').fill(' 云间 ')
    await editor.getByLabel('角色名称', { exact: true }).fill('晴川')
    await save.click()
    const renamed = section.getByRole('region', { name: '晴川 · 长安城的角色档案' })
    await expect(renamed).toContainText('云间 · ID 12345678901234567890')
    expect(records[0].draft).toMatchObject({ id: 'p1', name: '晴川', guild: '云间', gameId: '12345678901234567890' })
    const dialog = page.getByRole('dialog')
    const more = renamed.getByRole('button', { name: '更多操作' })
    await chooseProfileAction(renamed, '删除角色')
    await expect(dialog).toContainText('晴川 · 长安城')
    await expect(dialog).toContainText('无法撤销')
    await dialog.getByRole('button', { name: '取消' }).click()
    await expect(more).toBeFocused()
    await page.setViewportSize(minimumViewport)
    await openRoster(page)
    await expect(section.locator('.character-card')).toHaveCount(3)
    await expect(renamed).toContainText('云间')
    expect(await section.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    referenced.add('p1')
    await chooseProfileAction(renamed, '删除角色')
    await dialog.getByRole('button', { name: '确认删除' }).click()
    await expect(dialog.getByRole('alert')).toContainText('请先解除关联')
    await page.keyboard.press('Escape')
    await expect(more).toBeFocused()
    await renamed.getByRole('button', { name: '编辑', exact: true }).click()
    await gameId.fill('')
    await save.click()
    await expect(editor).not.toBeVisible()
    expect(records[0].draft.gameId).toBeUndefined()
    expect(records[0].draft.id).toBe('p1')
    referenced.clear()
    await chooseProfileAction(renamed, '删除角色')
    await dialog.getByRole('button', { name: '确认删除' }).click()
    await expect(renamed).not.toBeVisible()
    await expect(section.locator('.character-card')).toHaveCount(2)
    expect(records.map((p) => p.draft.id)).toEqual(['p0', 'p2'])
    for (const count of [2, 1]) {
        const card = section.locator('.character-card').first()
        await expect(section.locator('.character-card')).toHaveCount(count)
        await chooseProfileAction(card, '删除角色')
        await dialog.getByRole('button', { name: '确认删除' }).click()
    }
    await expect(section.getByRole('button', { name: '角色', exact: true })).toBeFocused()
    await expect(section.locator('.character-card')).toHaveCount(0)
    const empty = section.getByText('暂无角色', { exact: true })
    await expect(empty).toBeVisible()
    const box = (await empty.boundingBox())!
    const area = (await section.boundingBox())!
    expect(Math.abs(box.x + box.width / 2 - area.x - area.width / 2)).toBeLessThan(1)
    expect(Math.abs(box.y + box.height / 2 - area.y - area.height / 2)).toBeLessThan(32)
    expect(records).toHaveLength(0)
})

test(
    'the editor accepts pasted screenshots without extra clicks and leaves text pastes alone',
    { tag: '@fantasy.ocr' },
    async ({ page }) => {
        const records: CharacterProfile[] = []
        await mockCharacters(page, records)
        await page.setViewportSize(minimumViewport)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const section = await openRoster(page)
        await section.getByRole('button', { name: '角色', exact: true }).press('Enter')
        const editor = page.getByRole('dialog', { name: '添加角色档案' })
        const name = editor.getByLabel('角色名称', { exact: true })
        await expect(name).toBeFocused()
        const paste = (width: number) =>
            page.evaluate(async (w) => {
                const clipboardData = new DataTransfer()
                if (w) {
                    const canvas = document.createElement('canvas')
                    canvas.width = w
                    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((image) => resolve(image!)))
                    clipboardData.items.add(new File([blob], 'screen.png', { type: 'image/png' }))
                } else clipboardData.setData('text/plain', '普通文字')
                const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
                document.activeElement!.dispatchEvent(event)
                return event.defaultPrevented
            }, width)
        await editor.getByRole('tab', { name: '装备' }).click()
        await editor.getByRole('button', { name: '仓库' }).click()
        const stock = page.getByRole('dialog', { name: '仓库' })
        await stock.getByLabel('搜索图鉴').focus()
        expect((await stock.boundingBox())!.height).toBeLessThan((await editor.boundingBox())!.height)
        expect(await paste(320)).toBe(false)
        await stock.press('Escape')
        await editor.getByRole('tab', { name: '属性' }).click()
        await name.focus()
        expect(await paste(0)).toBe(false)
        expect(await paste(320)).toBe(true)
        const preview = editor.getByRole('img', { name: '角色截图预览' })
        await expect(preview).toHaveJSProperty('naturalWidth', 320)
        await expect(editor.getByLabel('速度', { exact: true })).toHaveValue('708')
        await expect(name).toHaveValue('测试角色')
        await expect(editor.getByText(/候选/)).toHaveCount(0)
        await editor.getByRole('tab', { name: '装备' }).click()
        expect(await paste(410)).toBe(true)
        await expect(preview).toHaveJSProperty('naturalWidth', 410)
        await expect(editor.getByLabel('速度', { exact: true })).toHaveValue('708')
        expect(await editor.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
        await editor.getByRole('button', { name: '清除截图' }).click()
        await expect(name).toHaveValue('测试角色')
        await expect(preview).toHaveCount(0)
        expect(await paste(305)).toBe(true)
        await expect(preview).toHaveJSProperty('naturalWidth', 305)
        await editor.getByRole('button', { name: '取消', exact: true }).click()
        expect(await paste(300)).toBe(false)
        expect(records).toHaveLength(0)
    },
)

test('editing the draft while OCR is pending protects manual changes', { tag: '@fantasy.ocr' }, async ({ page }) => {
    let finish!: (rows: string[][]) => void
    const pending = new Promise<string[][]>((resolve) => {
        finish = resolve
    })
    await mockCharacters(page, [], () => pending)
    const section = await openRoster(page)
    await section.getByRole('button', { name: '角色', exact: true }).click()
    const editor = page.getByRole('dialog', { name: '添加角色档案' })
    const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1])
    await editor
        .locator('input[type=file]')
        .setInputFiles({ name: 'panel.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
    const save = editor.getByRole('button', { name: '保存角色档案' })
    await expect(save).toBeDisabled()
    const speed = editor.getByLabel('速度', { exact: true })
    await speed.fill('999')
    finish([['速度：321']])
    await expect(editor.getByText('已保留手动修改，本次截图未填入。')).toBeVisible()
    await expect(save).toBeEnabled()
    await expect(speed).toHaveValue('999')
})

async function gearImport(page: Page, records: CharacterProfile[] = []) {
    let rows: string[][] = []
    let masked: string[][] = []
    let reads = 0
    await mockCharacters(page, records, () => (reads++ ? masked : rows))
    const section = await openRoster(page)
    if (records.length) {
        await section.getByRole('tab', { name: '装备' }).click()
        await section.getByRole('button', { name: '录入玉魄·阴' }).click()
    } else {
        await section.getByRole('button', { name: '角色', exact: true }).click()
        await page.getByRole('dialog').getByLabel('角色名称', { exact: true }).fill('青竹')
    }
    const editor = page.getByRole('dialog', { name: /添加角色档案|修改角色 ·/ })
    const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1])
    const scan = async (input: string[][], alternate = input) => {
        rows = input
        masked = alternate
        reads = 0
        await editor
            .locator('input[type=file]')
            .setInputFiles({ name: 'gear.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
        await expect(editor.getByRole('button', { name: '清除截图' })).toBeVisible()
    }
    return { editor, section, records, scan }
}

const jadePair = [
    ['命魂之玉'],
    ['气血回复效果+6'],
    ['上古玉晚·阳', '上古玉魄·阴'],
    ['物理塞击等级+10', '格挡值+18'],
    ['奇袭法术+0.5%', '奇袭法术+0.5%'],
    ['耐久度166', '耐久度167'],
    ['灵尘等级2', '灵尘等级3'],
    ['伤害+5［+12]', '气血+36［+126]'],
    ['治疗能力+4［+9]', '气血回复效果+7[+18]'],
    ['奇袭特技：[空】', '奇袭道具［空】'],
]

test('yang jade offers piercing as a base stat for manual entry and OCR', { tag: '@fantasy.ocr' }, async ({ page }) => {
    const { editor, records, section, scan } = await gearImport(page)
    await editor.getByRole('tab', { name: '装备' }).click()
    await editor.getByRole('button', { name: '录入玉魄·阴' }).click()
    const base = editor.locator('[data-section="base"]')
    await expect(base.locator('option[value="穿刺等级"]')).toHaveCount(0)
    await editor.getByRole('button', { name: '录入玉魄·阳' }).click()
    await editor.getByLabel('装备名称 1').fill('上古玉魄·阳')
    await base.getByLabel('基础属性名').selectOption('穿刺等级')
    await base.getByLabel('穿刺等级', { exact: true }).fill('+7')
    await editor.getByRole('button', { name: '保存角色档案' }).click()
    await expect(editor).toBeHidden()
    expect(records[0].draft.equipment[0].details).toContain('穿刺等级')
    await section.getByRole('tab', { name: '装备' }).click()
    const jade = section.getByRole('button', { name: '修改玉魄·阳：上古玉魄·阳' })
    await jade.hover()
    await expect(page.getByRole('tooltip').locator('.base .item')).toHaveText('穿刺等级+7')
    await jade.click()
    const edit = page.getByRole('dialog', { name: /修改角色 ·/ })
    await expect(edit.getByLabel('基础属性名')).toHaveValue('穿刺等级')
    await expect(edit.getByLabel('穿刺等级', { exact: true })).toHaveValue('+7')
    await edit.press('Escape')
    await expect(edit).toBeHidden()
    await section.getByRole('button', { name: '角色', exact: true }).click()
    await scan([
        ['上古玉魄阳'],
        ['穿刺等级+7'],
        ['奇袭法术+0.5%'],
        ['耐久度188'],
        ['灵尘等级3'],
        ['物理暴击等级+8［+18]'],
        ['速度+6［+13.5]'],
        ['奇袭特技：空]'],
    ])
    await expect(base.getByLabel('基础属性名')).toHaveValue('穿刺等级')
    await expect(base.getByLabel('穿刺等级', { exact: true })).toHaveValue('+7')
    await expect(editor.getByLabel('速度强化值')).toHaveValue('+13.5')
    await expect(editor.getByLabel('物理暴击等级强化值')).toHaveValue('+18')
})

test(
    'jade OCR separates paired columns, preserves the selected slot and deduplicates single crops',
    { tag: '@fantasy.ocr' },
    async ({ page }) => {
        const { editor, records, section, scan } = await gearImport(page)
        await editor.getByRole('tab', { name: '装备' }).click()
        await editor.getByRole('button', { name: '录入玉魄·阴' }).click()
        await scan(jadePair)
        await expect(editor.getByLabel('装备名称 1')).toHaveValue('上古玉魄·阴')
        await expect(editor.getByLabel('装备等级 1')).toHaveValue('')
        await expect(editor.getByLabel('奇袭法术', { exact: true })).toHaveValue('+0.5%')
        await expect(editor.getByLabel('气血回复效果强化值')).toHaveValue('+18')
        await expect(editor.getByLabel('奇袭道具', { exact: true })).toHaveValue('[空]')
        const yin =
            '格挡值：+18\n奇袭法术：+0.5%\n耐久度：167\n灵尘等级：3\n气血：+36 [+126]\n气血回复效果：+7 [+18]\n奇袭道具：[空]'
        const yang =
            '物理暴击等级：+10\n奇袭法术：+0.5%\n耐久度：166\n灵尘等级：2\n伤害：+5 [+12]\n治疗能力：+4 [+9]\n奇袭特技：[空]'
        await expect(editor.getByLabel('装备详情 1')).toHaveValue(yin)
        await scan([['上古玉晚·阳'], ['物理击等级+10'], ...jadePair.slice(4).map((row) => [row[0]])])
        await expect(editor.getByLabel('装备详情 2')).toHaveValue(yang)
        await scan([['上古玉', '·', '阴'], ...jadePair.slice(3).map((row) => [row[1]])])
        await expect(editor.getByLabel('装备详情 1')).toHaveValue(yin)
        expect(records).toHaveLength(0)
        await editor.getByRole('button', { name: '保存角色档案' }).click()
        await expect(editor).toBeHidden()
        expect(records[0].draft.equipment).toEqual([
            { name: '上古玉魄·阴', slot: 'jade-yin', details: yin },
            { name: '上古玉魄·阳', slot: 'jade-yang', details: yang },
        ])
        await section.getByRole('tab', { name: '装备' }).click()
        await expect(section.getByLabel('装备摘要')).toContainText('阳2')
        await expect(section.getByLabel('装备摘要')).toContainText('阴3')
    },
)

test(
    'gear OCR corrects catalog matches and keeps duplicate rolls but only the stone name and level',
    { tag: '@fantasy.ocr' },
    async ({ page }) => {
        const { editor, records, scan } = await gearImport(page)
        await scan([
            ['明月挡'],
            ['灵饰类型耳饰'],
            ['等级80'],
            ['法术防御+16'],
            ['耐久度171'],
            ['精炼等级4'],
            ['治疗能力+7[+12]'],
            ['治疗能力+10［+12]'],
            ['伤害+8[+16]'],
            ['特效：回春之术', '4级'],
            ['治疗能力+4'],
            ['【套装效果】', '远山'],
            ['治疗能力+24', '已生效'],
            ['制造者：测试'],
        ])
        await expect(editor.getByLabel('装备名称 1')).toHaveValue('明月珰')
        await expect(editor.getByLabel('治疗能力强化值')).toHaveCount(2)
        await expect(editor.getByLabel('钟灵石', { exact: true })).toHaveValue('回春之术(4级)')
        await expect(editor.getByLabel('装备详情 1')).toHaveValue(
            '法术防御：+16\n耐久度：171\n精炼：4\n治疗能力：+7 [+12]\n治疗能力：+10 [+12]\n伤害：+8 [+16]\n钟灵石：回春之术(4级)',
        )
        await scan([
            ['蝉翼丝甲'],
            ['装备条件等级130'],
            ['等级130五行木'],
            ['气血+200防御+215'],
            ['耐久度428'],
            ['锻炼等级5镶宝石光芒石'],
            ['敏捷-5体质+40'],
        ])
        await expect(editor.getByLabel('装备名称 2')).toHaveValue('蝉翼金丝甲')
        await expect(editor.getByLabel('装备详情 2')).toHaveValue(
            '五行：木\n气血：+200\n防御：+215\n耐久度：428\n锻炼：5\n镶嵌宝石：光芒石\n敏捷：-5\n体质：+40',
        )
        await scan([
            ['飞龙在天'],
            ['等级130五行木'],
            ['命中+660伤害+466'],
            ['耐久度70修理失收1次'],
            ['锻炼等级4镶嵌宝石红玛瑙'],
            ['体质+37'],
            ['临时伤害+13912/2113:44'],
        ])
        await expect(editor.getByLabel('装备等级 3')).toHaveValue('130')
        await expect(editor.getByLabel('装备详情 3')).toHaveValue(
            '五行：木\n命中：+660\n伤害：+466\n耐久度：70\n修理失败：1次\n锻炼：4\n镶嵌宝石：红玛瑙\n体质：+37',
        )
        await scan([
            ['黑魔冠'],
            ['等级80'],
            ['磨法+80防御+45'],
            ['耐久度907'],
            ['锻炼等级5', '钱宝石太阳石'],
            ['特技：起死回生'],
        ])
        await expect(editor.getByLabel('装备详情 4')).toHaveValue(
            '魔法：+80\n防御：+45\n耐久度：907\n锻炼：5\n镶嵌宝石：太阳石\n特技：起死回生',
        )
        await scan([['逸云佩'], ['灵饰类型', '佩饰'], ['等级80'], ['速度+15'], ['耐久度88'], ['气而回复效果+8[+16]']])
        await expect(editor.getByLabel('气血回复效果强化值')).toHaveValue('+16')
        await scan([
            ['墨扣'],
            ['灵饰类型手镯'],
            ['等级100'],
            ['抵抗封印等级+20'],
            ['耐久度416'],
            ['【套装效果】'],
            ['治疗能力+了(已生效)'],
        ])
        await expect(editor.getByLabel('装备名称 6')).toHaveValue('墨影扣')
        await expect(editor.getByLabel('装备详情 6')).toHaveValue('抵抗封印等级：+20\n耐久度：416')
        expect(records).toHaveLength(0)
    },
)

test(
    'gear effects repair broken names within their own dictionaries and preserve manual edits',
    { tag: '@fantasy.ocr' },
    async ({ page }) => {
        const { editor, records, scan } = await gearImport(page)
        await scan([
            ['黑魔冠'],
            ['等级80'],
            ['耐久度88'],
            ['特技：罗金钟'],
            ['特效：无级限'],
            ['特效：永不磨报'],
            ['套装效果：变身术之修罗愧'],
            ['鬼'],
            ['穿刺效果+0.88%'],
            ['开运孔数：2孔/3孔'],
        ])
        await expect(editor.getByLabel('装备详情 1')).toHaveValue(
            '耐久度：88\n特技：罗汉金钟\n特效：无级别限制\n特效：永不磨损\n套装效果：变身术之修罗傀儡鬼\n穿刺效果：+0.88%\n开运孔数：2孔/3孔',
        )
        await editor.getByLabel('套装', { exact: true }).fill('变身术之手填')
        await scan([
            ['万里追云履'],
            ['等级80'],
            ['耐久度99'],
            ['特技：四平'],
            ['特效：简易、永磨损'],
            ['【套装效果】'],
            ['附加状态碎星决'],
        ])
        await expect(editor.getByLabel('特技', { exact: true })).toHaveValue('四海升平')
        await expect(editor.getByLabel('特效', { exact: true })).toHaveValue('简易、永不磨损')
        await expect(editor.getByLabel('套装', { exact: true })).toHaveValue('附加状态碎星诀')
        await scan([['蝉翼金丝甲'], ['等级130'], ['耐久度88'], ['套装：变身术之修罗鬼(3/5)']])
        await expect(editor.getByLabel('套装', { exact: true })).toHaveValue('变身术之修罗傀儡鬼(3/5)')
        await scan(
            [['兽王腰带'], ['等级70'], ['耐久度99'], ['特效：惯怒'], ['套装效果追加法术龙卷击']],
            [['兽王腰带'], ['等级70'], ['耐久度99'], ['特效：愤怒'], ['套装效果追加法术龙卷击']],
        )
        await expect(editor.getByLabel('装备详情 4')).toHaveValue('耐久度：99\n特效：愤怒\n套装效果：追加法术龙卷雨击')
        await scan([['飞龙在天'], ['等级130'], ['耐久度88'], ['套装效果：'], ['变身术之猫灵（'], ['人'], ['型）']])
        await expect(editor.getByLabel('套装', { exact: true })).toHaveValue('变身术之猫灵(人型)')
        await editor.getByRole('button', { name: '保存角色档案' }).click()
        await expect(editor).toBeHidden()
        expect(records[0].draft.equipment.find((item) => item.name === '黑魔冠')?.details).toContain(
            '套装效果：变身术之手填',
        )
    },
)

test(
    'stone OCR keeps the read level and never copies suit or single-item bonuses',
    { tag: '@fantasy.ocr' },
    async ({ page }) => {
        const { editor, scan } = await gearImport(page)
        await scan([
            ['明月珰'],
            ['灵饰类型耳饰'],
            ['等级80'],
            ['耐久度88'],
            ['特效：回春之木（4级）'],
            ['治疗能力+4'],
            ['【套装效果】'],
            ['治疗能力+24'],
        ])
        await expect(editor.getByLabel('装备详情 1')).toHaveValue('耐久度：88\n钟灵石：回春之术(4级)')
        await scan([['逸云佩'], ['灵饰类型佩饰'], ['等级80'], ['耐久度99'], ['钟灵石：健飞'], ['6级'], ['速度+6']])
        await expect(editor.getByLabel('装备详情 2')).toHaveValue('耐久度：99\n钟灵石：健步如飞(6级)')
        await scan([['墨影扣'], ['灵饰类型手镯'], ['等级100'], ['耐久度66'], ['套装：宿敌·大官府（3级）']])
        await expect(editor.getByLabel('钟灵石', { exact: true })).toHaveValue('宿敌·大唐官府(3级)')
        await scan([['芙蓉戒'], ['灵饰类型戒指'], ['等级80'], ['耐久度66'], ['特效：未知名称(5级)']])
        await expect(editor.getByLabel('钟灵石', { exact: true })).toHaveValue('未知名称(5级)')
    },
)

test(
    'ambiguous effects and unrelated text are never completed from a shared prefix',
    { tag: '@fantasy.ocr' },
    async ({ page }) => {
        const { editor, scan } = await gearImport(page)
        await scan([
            ['黑魔冠'],
            ['等级80'],
            ['耐久度80'],
            ['特技：清诀'],
            ['特效：惯怒'],
            ['套装效果：变身术之修罗傀儡'],
            ['开运孔数：1孔/3孔'],
        ])
        await expect(editor.getByLabel('装备详情 1')).toHaveValue(
            '耐久度：80\n特技：清诀\n特效：惯怒\n套装效果：变身术之修罗傀儡\n开运孔数：1孔/3孔',
        )
        await scan(
            [['兽王腰带'], ['等级70'], ['耐久度42'], ['特效：暴怒'], ['套装：变身术之夜'], ['制造者：测试']],
            [['兽王腰带'], ['等级70'], ['耐久度42'], ['特效：愤怒'], ['套装：变身术之夜'], ['制造者：测试']],
        )
        await expect(editor.getByLabel('装备详情 2')).toHaveValue('耐久度：42\n特效：暴怒\n套装：变身术之夜')
        await scan([
            ['万里追云履'],
            ['等级80'],
            ['耐久度88'],
            ['【套装效果】远山'],
            ['背景文字'],
            ['熔炼效果：'],
            ['+3防御'],
        ])
        await expect(editor.getByLabel('装备详情 3')).not.toHaveValue(/远山|背景文字/)
    },
)

test(
    'melting after the maker stays editable and separate from base and gem stats',
    { tag: '@fantasy.ocr' },
    async ({ page }) => {
        const { editor, records, section, scan } = await gearImport(page)
        await scan([
            ['兽王腰带'],
            ['等级70五行水'],
            ['气血+150防御+45'],
            ['耐久度148'],
            ['锻炼等级6镶宝石黑宝石'],
            ['速度+48'],
            ['特效：愤怒'],
            ['开运孔数：1孔/3孔'],
            ['制造者：测试'],
            ['伤害+99'],
            ['熔炼效果：'],
            ['+1防御', '+10气血'],
        ])
        const base = editor.locator('[data-section="base"]')
        const melt = editor.locator('[data-section="melt"]')
        await expect(base.getByLabel('防御', { exact: true })).toHaveValue('+45')
        await expect(base.getByLabel('气血', { exact: true })).toHaveValue('+150')
        await expect(editor.locator('[data-section="gem"]').getByLabel('速度', { exact: true })).toHaveValue('+48')
        await expect(melt.getByLabel('防御', { exact: true })).toHaveValue('+1')
        await expect(melt.getByLabel('气血', { exact: true })).toHaveValue('+10')
        await melt.getByLabel('防御', { exact: true }).fill('+2')
        await scan([['黑魔冠'], ['等级80'], ['魔法+80防御+45'], ['耐久度907'], ['熔炼效果：防御−3魔法+5']])
        await expect(melt.getByLabel('防御', { exact: true })).toHaveValue('-3')
        await expect(melt.getByLabel('魔法', { exact: true })).toHaveValue('+5')
        await editor.getByRole('button', { name: '保存角色档案' }).click()
        await expect(editor).toBeHidden()
        expect(records[0].draft.equipment[0].details).not.toMatch(/制造者|伤害/)
        await section.getByRole('tab', { name: '装备' }).click()
        const belt = section.getByRole('button', { name: '修改腰带：兽王腰带' })
        await belt.hover()
        const group = page.getByRole('tooltip').locator('.group').filter({ hasText: '熔炼' })
        await expect(group.locator('.item')).toHaveText(['防御+2', '气血+10'])
        await belt.click()
        await expect(melt.getByLabel('防御', { exact: true })).toHaveValue('+2')
    },
)

test('old spirit bonuses are hidden without changing the source or losing actual rolls', async ({ page }) => {
    const details = '治疗能力：+7 [+12]\n特效：回春之术(4级)\n特效加成：治疗能力+4\n套装效果：治疗能力+24(已生效)'
    const records: CharacterProfile[] = [
        {
            revision: 1,
            savedAt: '2026-12-14T00:00:00Z',
            draft: {
                id: 'legacy',
                name: '青竹',
                school: '',
                server: '',
                level: 100,
                metrics: [],
                pets: [],
                equipment: [{ name: '芙蓉戒', slot: 'ring', details }],
            },
        },
    ]
    await mockCharacters(page, records)
    const section = await openRoster(page)
    await section.getByRole('tab', { name: '装备' }).click()
    const ring = section.getByRole('button', { name: '修改戒指：芙蓉戒' })
    await ring.hover()
    const tip = page.getByRole('tooltip')
    await expect(tip).toContainText('回春之术(4级)')
    await expect(tip.locator('dt')).toHaveText(['附加', '钟灵石'])
    await expect(tip).not.toContainText(/\+4|\+24|已生效/)
    await ring.click()
    const editor = page.getByRole('dialog')
    await expect(editor.getByRole('heading', { name: '钟灵石' })).toBeVisible()
    await expect(editor.getByLabel('治疗能力强化值')).toHaveValue('+12')
    await expect(editor.locator('[data-section="套装"], [data-section="特效"]')).toHaveCount(0)
    await editor.getByLabel('装备等级 1').fill('80')
    await editor.getByRole('button', { name: '保存角色档案' }).click()
    await expect(editor).toBeHidden()
    expect(records[0].draft.equipment[0].details).toBe(details)
})

test(
    'ambiguous gear, missing polarity and incomplete pairs cannot change a draft',
    { tag: '@fantasy.ocr' },
    async ({ page }) => {
        const { editor, scan } = await gearImport(page)
        for (const rows of [
            [['紫金磐龙'], ['等级150'], ['耐久度500']],
            [['上古玉魄'], ['防御39']],
            [['上古玉魄'], ['灵尘等级3'], ['防御+39']],
            [['上古玉魄·阴'], ['灵尘等级2'], ['奇袭特技：[空]']],
            [['上古玉魄·阳', '上古玉魄·阴'], ['灵尘等级3']],
            [
                ['上古玉魄·阳', '上古玉魄'],
                ['耐久度166', '耐久度167'],
                ['灵尘等级2', '灵尘等级3'],
            ],
            [['上古玉魄·阳', '上古玉魄'], ['伤害+5', '格挡值+18'], ['耐久度166']],
            [
                ['上古玉魄', '上古玉魄·阴'],
                ['奇袭法术+0.5%', '奇袭法术+0.5%'],
                ['格挡值+18', '防御+39'],
            ],
            [
                ['上古玉魄·阳', '上古玉魄·阴'],
                ['耐久度166耐久度167', '格挡值+18'],
            ],
        ]) {
            await scan(rows)
            await expect(editor.getByText(/未能确认装备/)).toBeVisible()
            await expect(editor.getByRole('tab', { name: '属性' })).toHaveAttribute('aria-selected', 'true')
        }
    },
)

test(
    'a jade pair replaces occupied slots only after confirmation and never leaves extra items',
    { tag: '@fantasy.ocr' },
    async ({ page }) => {
        const { editor, scan, records } = await gearImport(page, [
            {
                revision: 1,
                savedAt: '2026-12-14T00:00:00Z',
                draft: {
                    id: 'slots',
                    name: '青竹',
                    school: '',
                    server: '',
                    level: 100,
                    metrics: [],
                    pets: [],
                    equipment: [{ name: '手填', details: '伤害：+3', slot: 'jade-yang' }],
                },
            },
        ])
        await scan(jadePair)
        const confirm = page.getByRole('dialog', { name: '替换已录入的装备？' })
        await expect(confirm).toContainText('玉魄·阳')
        await confirm.getByRole('button', { name: '取消' }).click()
        await expect(editor.getByLabel('装备名称 2')).toHaveValue('')
        await expect(editor.getByRole('button', { name: '上古玉魄·阳' })).toHaveCount(0)
        await expect(editor.getByRole('button', { name: '手填' })).toBeVisible()
        await scan(jadePair)
        await confirm.getByRole('button', { name: '替换', exact: true }).click()
        await expect(editor.getByLabel('装备名称 2')).toHaveValue('上古玉魄·阴')
        await expect(editor.getByLabel('部位 2').locator('option[value="jade-yang"]')).toHaveCount(0)
        await editor.getByRole('button', { name: '保存角色档案' }).click()
        await expect(editor).toBeHidden()
        expect(records[0].draft.equipment.map((item) => item.name)).toEqual(['上古玉魄·阳', '上古玉魄·阴'])
        expect(records[1].draft.equipment[0].name).toBe('手填')
    },
)

test(
    'experience recovers a faint slash and marks only overwritten numbers until editing ends',
    { tag: '@fantasy.ocr' },
    async ({ page }) => {
        const records: CharacterProfile[] = [
            {
                revision: 1,
                savedAt: '2026-12-19T00:00:00Z',
                draft: {
                    id: 'p',
                    name: '少侠',
                    level: 129,
                    server: '',
                    school: '',
                    pets: [],
                    equipment: [],
                    metrics: [
                        { group: 'attributes', name: '人物经验', value: 0 },
                        { group: 'attributes', name: '速度', value: 409 },
                        { group: 'attributes', name: '气血', value: 3462 },
                    ],
                },
            },
        ]
        let amount = ['2274092114142174']
        await mockCharacters(page, records, () => [
            ['人物属性'],
            ['名称', '少侠', '等级', '130'],
            ['经验', ...amount],
            ['速度', '435', '教捷', '177'],
            ['气血', '3462'],
        ])
        const section = await openRoster(page)
        const edit = section.getByRole('button', { name: '编辑', exact: true })
        await edit.click()
        const editor = page.getByRole('dialog')
        const png = await page.evaluate(() => {
            // 模拟 17 个字形，底色上的斜杠亮度低于白字。OCR 可能丢失它，也可能读成 1。
            const canvas = document.createElement('canvas')
            const ctx = canvas.getContext('2d')!
            for (let i = 0; i < 17; i++) {
                ctx.fillStyle = i === 8 ? '#a0a0a0' : '#fff'
                for (let y = 0; y < 25; y++) {
                    const x = i === 8 ? 164 - Math.floor(y / 6) : 120 + i * 5 + (i > 8 ? 1 : 0)
                    ctx.fillRect(x, 90 + y, i === 8 ? 1 : 3, 1)
                }
            }
            return canvas.toDataURL().split(',')[1]
        })
        const scan = async () => {
            await editor
                .locator('input[type=file]')
                .setInputFiles({ name: 'attrs.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
            await expect(editor.getByRole('button', { name: '清除截图' })).toBeVisible()
        }
        await scan()
        const xp = editor.getByLabel('当前经验')
        const required = editor.getByLabel('升级所需经验')
        const speed = editor.getByLabel('速度', { exact: true })
        await expect(xp).toHaveValue('22740921')
        await expect(required).toHaveValue('14142174')
        await expect(xp).toHaveAccessibleDescription('识别更新 · 0 → 22740921')
        await expect(required).not.toContainClass('is-updated')
        await expect(editor.getByLabel('气血', { exact: true })).not.toContainClass('is-updated')
        await expect(editor.getByLabel('等级（可留空）')).toContainClass('is-updated')
        await expect(editor.getByLabel('敏捷', { exact: true })).toHaveValue('177')
        await expect(speed).toContainClass('is-updated')
        await expect(speed).toHaveCSS('box-shadow', 'none')
        expect(
            await speed.evaluate((input) => {
                const row = input.closest('label')!
                return (
                    getComputedStyle(row).backgroundColor === getComputedStyle(input).backgroundColor &&
                    getComputedStyle(row.querySelector('span')!, '::after').content === 'none'
                )
            }),
        ).toBe(true)
        await speed.hover()
        await expect(page.getByRole('tooltip')).toContainText('409 → 435')
        await speed.fill('409')
        await expect(speed).not.toContainClass('is-updated')
        amount = ['21740921114142174']
        await scan()
        await expect(xp).toHaveValue('21740921')
        amount = ['2174092199999999']
        await scan()
        await expect(xp).toHaveValue('21740921')
        await expect(required).toHaveValue('14142174')
        amount = ['100', '/', '200']
        await scan()
        await expect(xp).toHaveValue('100')
        await expect(required).toHaveValue('200')
        await editor.getByRole('button', { name: '取消', exact: true }).click()
        await edit.click()
        await expect(editor.locator('.is-updated')).toHaveCount(0)
        await expect(xp).toHaveValue('0')
        expect(records).toHaveLength(1)
    },
)

test(
    'panel layout pairs levels, preserves resources and isolates pet and equipment imports',
    { tag: '@fantasy.ocr' },
    async ({ page }) => {
        let rows = [
            ['人物属性'],
            ['名称', '青竹', '等级', '120'],
            ['帮派', '云间', '帮贡', '20'],
            ['门派', '凌波城', '门贡', '32'],
            ['气血', '3010/3420/3600'],
            ['魔法', '8171817', '活力', '745/890'],
            ['伤害', '1200', '体质', '110'],
            ['经验', '120000/240000'],
        ]
        const records: CharacterProfile[] = []
        await mockCharacters(page, records, () => rows)
        const section = await openRoster(page)
        await section.getByRole('button', { name: '角色', exact: true }).click()
        const editor = page.getByRole('dialog', { name: '添加角色档案' })
        const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1])
        const scan = () =>
            editor
                .locator('input[type=file]')
                .setInputFiles({ name: 'panel.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
        await editor.getByRole('tab', { name: '修炼' }).click()
        await scan()
        await expect(editor.getByRole('tab', { name: '属性' })).toHaveAttribute('aria-selected', 'true')
        for (const [key, value] of Object.entries({
            角色名称: '青竹',
            当前经验: '120000',
            升级所需经验: '240000',
            帮派: '云间',
            门派: '凌波城',
            气血: '3600',
            魔法: '817',
            活力: '890',
            体质: '110',
        })) {
            await expect(editor.getByLabel(key, { exact: true })).toHaveValue(value)
        }
        await expect(editor.locator('.experience')).toContainText('50%')
        rows = [['人物属性'], ['经验', '3,777.2万 / 0.42亿']]
        await scan()
        await expect(editor.getByLabel('当前经验')).toHaveValue('37772000')
        await expect(editor.getByLabel('升级所需经验')).toHaveValue('42000000')
        rows = [
            ['E', '人物属性', '?'],
            ['门派', '凌波城'],
            ['经验', '22740921', '/14142174', '升级'],
        ]
        await scan()
        await expect(editor.getByLabel('当前经验')).toHaveValue('22740921')
        await expect(editor.getByLabel('升级所需经验')).toHaveValue('14142174')
        await editor.getByLabel('升级所需经验').fill('240000')
        await editor.getByLabel('当前经验').fill('300000')
        await expect(editor.locator('.experience')).toContainText('100%')
        await editor.getByLabel('游戏 ID').fill('12345678901234567890')
        rows = [['人物属性'], ['人物ID', '12345678901234567891'], ['速度', '987']]
        await scan()
        await expect(editor.getByText(/与当前档案不同/)).toBeVisible()
        await expect(editor.getByLabel('速度', { exact: true })).toHaveValue('')
        await editor.getByLabel('角色名称', { exact: true }).fill('青·竹')
        rows = [['师门技能'], ['天地无极'], ['110'], ['九转玄功'], ['85'], ['吞山河'], ['105']]
        await scan()
        await expect(editor.getByLabel('气吞山河', { exact: true })).toHaveValue('105')
        await expect(editor.getByLabel('九转玄功')).toHaveValue('85')
        rows = [['辅助技能'], ['强身术', '109']]
        await scan()
        await expect(editor.getByLabel('强身术', { exact: true })).toHaveValue('109')
        rows = [['角色自身修炼'], ['攻击修炼', '等级：13/20'], ['防御修炼', '等级：0/20']]
        await scan()
        await expect(editor.getByLabel('攻击修炼', { exact: true })).toHaveValue('13')
        await expect(editor.getByLabel('防御修炼', { exact: true })).toHaveValue('0')
        rows = [
            ['召唤兽属性'],
            ['青鸟'],
            ['110级'],
            ['青鸟', '改名'],
            ['气血', '2170/4238'],
            ['攻击', '2150'],
            ['攻击资质', '1450'],
            ['成', '长', '1.255'],
        ]
        await scan()
        await expect(editor.getByLabel('召唤兽等级 1')).toHaveValue('110')
        await expect(editor.getByLabel('气血', { exact: true })).toHaveValue('4238')
        await expect(editor.getByLabel('召唤兽详情 1')).toHaveValue(/气血：4238/)
        await expect(editor.getByLabel('召唤兽详情 1')).toHaveValue(/成长：1.255/)
        rows = [['墨影扣'], ['等级100'], ['耐久度123'], ['精炼等级3'], ['防御+25']]
        await scan()
        await expect(editor.getByLabel('装备名称 1')).toHaveValue('墨影扣')
        await expect(editor.getByLabel('部位 1', { exact: true })).toHaveValue('bracelet')
        await editor.getByRole('tab', { name: '属性' }).click()
        await scan()
        await expect(editor.getByLabel('装备名称 1')).toHaveValue('墨影扣')
        expect(records).toHaveLength(0)
        await editor.getByRole('button', { name: '保存角色档案' }).click()
        await expect(editor).not.toBeVisible()
        expect(records[0].draft.equipment).toHaveLength(1)
        expect(records[0].draft.equipment[0].details).toContain('精炼：3')
        expect(records[0].draft.pets[0].details).toContain('攻击资质：1450')
        expect(records[0].draft.metrics.some((m) => m.value === 2150)).toBe(false)
        expect(records[0].draft.name).toBe('青·竹')
        const experience = section.getByRole('button', { name: /人物经验/ })
        await expect(experience).toContainText('30万')
        await expect(experience).toContainText('24万')
        await experience.press('Enter')
        const quick = page.getByRole('dialog', { name: '快速修改 · 人物经验' })
        await expect(quick.getByLabel('当前经验')).toBeFocused()
        await expect(quick.getByLabel('当前经验')).toHaveValue('300000')
        await quick.getByLabel('当前经验').fill('0')
        await expect(quick.locator('.percent')).toHaveText('0%')
        await quick.getByLabel('升级所需经验').fill('0')
        await expect(quick.locator('.percent')).toHaveCount(0)
        await quick.getByLabel('升级所需经验').fill('600000')
        await quick.getByRole('button', { name: '保存', exact: true }).click()
        await expect(experience).toContainText('60万')
        await expect(experience).toContainText('0%')
    },
)

test(
    'profile metric imports guard identity, preserve zero, and feed the calculator without writing trials back',
    { tag: ['@fantasy.ocr', '@fantasy.growth'] },
    async ({ page }) => {
        const records: CharacterProfile[] = [
            {
                revision: 1,
                savedAt: '2026-12-14T00:00:00Z',
                draft: {
                    id: 'review',
                    name: '测试角色',
                    school: '大唐官府',
                    server: '甲区',
                    gameId: '12345',
                    level: 109,
                    equipment: [],
                    pets: [],
                    metrics: [
                        { group: 'attributes', name: '速度', value: 610 },
                        { group: 'attributes', name: '帮贡', value: 10 },
                        { group: 'training', name: '攻击修炼', value: 9 },
                        { group: 'life-skills', name: '强身术', value: 105 },
                        { group: 'school-skills', name: '为官之道', value: 100 },
                    ],
                },
            },
        ]
        await mockCharacters(page, records)
        await page.setViewportSize(minimumViewport)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const section = await openRoster(page)
        const editor = page.getByRole('dialog', { name: /修改角色 ·/ })
        const speed = section.getByRole('button', { name: '修改速度，当前 610' })
        await speed.press('Enter')
        await page.getByRole('dialog', { name: '快速修改 · 速度' }).getByRole('button', { name: '完整编辑' }).click()
        await expect(editor.getByRole('textbox', { name: '速度', exact: true })).toBeFocused()
        const importPanel = editor.getByText('识别原文', { exact: true })
        await importPanel.click()
        const source = editor.getByLabel('角色截图识别原文')
        const check = editor.getByRole('button', { name: '填入草稿' })
        await source.fill('法术伤害：2000\n法术防御：1200\n临时伤害：123\n防御：1,23\n气血：1,234,567\n魔法防御：500')
        await check.click()
        for (const [key, value] of Object.entries({
            法伤: '2000',
            法防: '1200',
            气血: '1234567',
            伤害: '',
            防御: '',
        })) {
            await expect(editor.getByLabel(key, { exact: true })).toHaveValue(value)
        }
        for (const identity of ['服务器：乙区', '游戏 ID：54321', '名称：测试角色，区服：甲区，角色ID：5555']) {
            await source.fill(identity + '\n速度：611')
            await check.click()
            await expect(editor.getByLabel('速度', { exact: true })).toHaveValue('610')
            await expect(editor.getByRole('status')).toContainText('与当前档案不同')
        }
        await source.fill('游戏 ID：0012345\n服务器：甲区\n速度：620 防御：512')
        await check.click()
        await expect(editor.getByLabel('速度', { exact: true })).toHaveValue('620')
        await expect(editor.getByLabel('防御', { exact: true })).toHaveValue('512')
        await source.fill(
            '攻击修炼 等级：11/20 修炼经验：30/1910\n防御修炼 等级：0/20\n速度 123\n速度 456\n气血 123/456',
        )
        await check.click()
        await expect(editor.getByLabel('攻击修炼', { exact: true })).toHaveValue('11')
        await expect(editor.getByLabel('防御修炼', { exact: true })).toHaveValue('0')
        await source.fill('名称：另一位角色\n等级：129\n速度 720')
        await check.click()
        await expect(editor.getByRole('status')).toContainText('与当前档案不同')
        await expect(editor.getByRole('tab', { name: '修炼' })).toHaveAttribute('aria-selected', 'true')
        await editor.getByRole('tab', { name: '属性' }).click()
        await expect(editor.getByLabel('速度', { exact: true })).toHaveValue('620')
        await expect(editor.getByLabel('角色名称', { exact: true })).toHaveValue('测试角色')
        await editor.getByRole('button', { name: '取消', exact: true }).click()
        expect(records).toHaveLength(1)
        await speed.press('Enter')
        await page.getByRole('dialog', { name: '快速修改 · 速度' }).getByRole('button', { name: '完整编辑' }).click()
        await expect(editor.getByText('粘贴截图', { exact: false })).toBeVisible()
        const screenshot = await page.evaluate(() => {
            const canvas = document.createElement('canvas')
            return canvas.toDataURL().split(',')[1]
        })
        await editor
            .locator('input[type=file]')
            .setInputFiles({ name: 'role.png', mimeType: 'image/png', buffer: Buffer.from(screenshot, 'base64') })
        await expect(editor.getByRole('img', { name: '角色截图预览' })).toBeVisible()
        await expect(editor.getByRole('textbox', { name: '速度', exact: true })).toHaveValue('708')
        const updateColor = await editor
            .locator('input.is-updated')
            .first()
            .evaluate((el) => getComputedStyle(el).backgroundColor)
        for (const [tab, name] of [
            ['师门', '为官之道'],
            ['辅助', '强身术'],
            ['修炼', '攻击修炼'],
        ]) {
            await editor.getByRole('tab', { name: tab, exact: true }).click()
            const input = editor.getByRole('textbox', { name, exact: true })
            await expect(input).toContainClass('is-updated')
            await expect(input).toHaveCSS('box-shadow', 'none')
            await expect(input).toHaveCSS('background-color', updateColor)
            await expect(
                editor.locator('.metric-field, .skill').filter({ has: page.locator('input.is-updated') }),
            ).toHaveCSS('background-color', updateColor)
        }
        for (const tab of ['装备', '召唤兽']) {
            await editor.getByRole('tab', { name: tab, exact: true }).click()
            await expect(editor.locator('.is-updated')).toHaveCount(0)
        }
        await editor.getByRole('tab', { name: '属性', exact: true }).click()
        await editor.getByLabel('帮贡', { exact: true }).fill('')
        await editor.getByLabel('气血', { exact: true }).fill('0')
        await editor.getByRole('tab', { name: '修炼' }).click()
        await expect(editor.getByLabel('攻击修炼', { exact: true })).toHaveValue('11')
        await editor.getByLabel('攻击控制力', { exact: true }).fill('7')
        await editor.getByRole('tab', { name: '辅助' }).click()
        await expect(editor.getByLabel('强身术', { exact: true })).toHaveValue('120')
        await editor.getByLabel('强身术', { exact: true }).fill('90')
        await editor.getByRole('button', { name: '新增剧情技能' }).click()
        await editor.getByLabel('剧情技能名称 1').selectOption('变化之术')
        await editor.getByLabel('变化之术', { exact: true }).fill('3')
        await editor.getByRole('tab', { name: '师门' }).click()
        const schoolSkill = editor.getByLabel('为官之道', { exact: true })
        await expect(schoolSkill).toHaveValue('105')
        await schoolSkill.fill('181')
        const save = editor.getByRole('button', { name: '保存角色档案' })
        await save.click()
        await expect(editor.getByRole('alert')).toContainText('180')
        expect(records).toHaveLength(1)
        await schoolSkill.fill('106')
        await save.click()
        await expect(editor).not.toBeVisible()
        await expect(section.getByRole('button', { name: '修改气血，当前 0' })).toBeVisible()
        await expect(section.getByRole('button', { name: '修改帮贡，当前 未录入' })).toBeVisible()
        expect(records[0].draft.metrics).toHaveLength(7)
        expect(records[0].draft.metrics).toContainEqual({ group: 'story-skills', name: '变化之术', value: 3 })
        await section.getByRole('button', { name: '编辑', exact: true }).click()
        await editor.getByLabel('门派', { exact: true }).selectOption('龙宫')
        await editor.getByRole('tab', { name: '师门' }).click()
        await expect(editor.getByRole('textbox', { name: '九龙诀' })).toHaveValue('')
        await expect(editor.getByRole('textbox', { name: /项目名称/ })).toHaveValue('为官之道')
        await editor.getByRole('button', { name: '取消', exact: true }).click()
        await page
            .getByRole('navigation', { name: '一级导航' })
            .getByRole('button', { name: '梦幻助手', exact: true })
            .press('ArrowRight')
        await page
            .getByRole('navigation', { name: '梦幻助手二级导航' })
            .getByRole('button', { name: '工具箱', exact: true })
            .click()
        await page
            .getByRole('region', { name: '工具箱', exact: true })
            .getByRole('button', { name: '养成计算器', exact: true })
            .click()
        await page.getByRole('radio', { name: '综合计算' }).press('Space')
        for (const [name, value] of [
            ['攻击修炼', '11'],
            ['攻击控制力', '7'],
            ['强身术', '90'],
            ['为官之道', '106'],
        ]) {
            await expect(page.getByLabel(`${name}当前`, { exact: true })).toHaveValue(value)
        }
        await page.getByLabel('攻击修炼目标').fill('13')
        expect(records).toHaveLength(2)
        expect(records[0].draft.metrics).toContainEqual({ group: 'training', name: '攻击修炼', value: 11 })
    },
)

test('slot catalog and pet skills keep previous snapshots independent even when images are missing', async ({
    page,
}) => {
    const records: CharacterProfile[] = [
        {
            revision: 1,
            savedAt: '2026-10-03T03:04:00Z',
            draft: {
                id: 'growth',
                name: '清溪',
                server: '',
                school: '',
                level: 90,
                metrics: [{ group: 'attributes', name: '速度', value: 0 }],
                equipment: [],
                pets: [],
            },
        },
    ]
    const original = structuredClone(records[0])
    await mockCharacters(page, records)
    await page.route('**/game/icons/**', (route) => route.abort())
    await page.setViewportSize(minimumViewport)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const section = await openRoster(page)
    await section.getByRole('tab', { name: '装备' }).click()
    await expect(section.getByText('点击空位录入装备')).toBeVisible()
    await section.getByRole('button', { name: '录入戒指' }).press('Enter')
    const dialog = page.getByRole('dialog', { name: /修改角色 ·/ })
    await dialog.getByText('从部位图鉴选择').press('Enter')
    await dialog.getByLabel('搜索图鉴').fill('金麟绕')
    await dialog.getByLabel('搜索图鉴').press('Enter')
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: /金麟绕/ }).press('Enter')
    await expect(dialog.getByText('从部位图鉴选择')).toBeFocused()
    await expect(dialog.getByLabel('装备名称 1')).toHaveValue('金麟绕')
    await expect(dialog.getByLabel('装备等级 1')).toHaveValue('100')
    await dialog.getByText('更多信息', { exact: true }).click()
    await dialog.getByLabel('装备详情 1').fill('特效：简易\n精炼：6')
    await dialog.getByRole('button', { name: '保存角色档案' }).click()
    const ring = section.getByRole('button', { name: '修改戒指：金麟绕' })
    await expect(ring.getByText('金麟绕')).toBeVisible()
    await expect(ring.locator('img')).toHaveCount(0)
    await expect(section.getByLabel('装备摘要')).toContainText('戒6')
    await expect(section.getByLabel('装备摘要')).toContainText('头—')
    await section.getByRole('tab', { name: '召唤兽' }).click()
    await section.getByRole('button', { name: '添加召唤兽' }).press('Enter')
    await expect(dialog.getByLabel('召唤兽名称 1')).toBeFocused()
    await dialog.getByLabel('召唤兽名称 1').fill('戒指')
    await dialog.getByText('更多信息', { exact: true }).click()
    await dialog.getByLabel('召唤兽详情 1').fill('气血：3500\n成长:1.250')
    await dialog.getByLabel('召唤兽头像 1').selectOption('pet-12071')
    await dialog.getByText('从技能图鉴选择').click()
    await dialog.getByLabel('搜索图鉴').fill('必杀')
    await dialog.getByRole('button', { name: '必杀', exact: true }).click()
    await expect(dialog.getByLabel('召唤兽技能 1')).toHaveValue('必杀')
    await dialog.getByRole('button', { name: '替换技能 必杀' }).click()
    const picker = page.getByRole('dialog', { name: '替换技能 必杀' })
    await picker.getByLabel('搜索图鉴').fill('连击')
    await picker.getByRole('button', { name: '连击', exact: true }).click()
    await expect(dialog.getByLabel('召唤兽技能 1')).toHaveValue('连击')
    await dialog.getByRole('button', { name: '移除技能 连击' }).click()
    await expect(dialog.getByLabel('召唤兽技能 1')).toHaveValue('')
    const avatar = dialog.getByRole('button', { name: '选择召唤兽头像' })
    await avatar.click()
    const portraits = page.getByRole('dialog', { name: '选择召唤兽头像' })
    await portraits.press('Escape')
    await expect(avatar).toBeFocused()
    await avatar.click()
    await portraits.getByLabel('搜索图鉴').fill('兔子怪')
    await portraits.getByRole('button', { name: '兔子怪', exact: true }).click()
    await expect(dialog.getByLabel('召唤兽头像 1')).toHaveValue('pet-2001')
    await dialog.getByLabel('召唤兽技能 1').fill('必杀、临时技能、必杀')
    await dialog.getByRole('tab', { name: '属性' }).click()
    await dialog.getByLabel('等级（可留空）').fill('95')
    await dialog.getByLabel('速度', { exact: true }).fill('')
    await dialog.getByRole('button', { name: '保存角色档案' }).click()
    const pet = section.getByRole('button', { name: '修改召唤兽：戒指' })
    await expect(pet.getByText('必杀', { exact: true })).toBeVisible()
    await expect(pet.getByText('临时技能')).toBeVisible()
    await expect(pet.getByText('3500')).toBeVisible()
    await expect(pet.locator('img')).toHaveCount(0)
    await section.getByRole('button', { name: '编辑', exact: true }).click()
    await dialog.getByRole('button', { name: '保存角色档案' }).click()
    await expect(dialog).toBeHidden()
    expect(records[0].draft.pets[0].slot).toBeUndefined()
    expect(records[2].draft.pets).toEqual([])
    expect(records[3]).toEqual(original)
    await chooseProfileAction(section, '成长记录')
    const history = page.getByRole('dialog', { name: '成长记录' })
    await expect(history.getByText('所选版本没有差异。')).toBeVisible()
    await history.getByLabel('起始版本').selectOption('1')
    await expect(history.getByText('+5', { exact: true })).toBeVisible()
    const before = history.getByRole('region', { name: '修改前' })
    const after = history.getByRole('region', { name: '修改后' })
    await expect(before).toContainClass('is-glass')
    await expect(after).toContainClass('is-glass')
    await expect(before.locator('.change').filter({ hasText: '速度' }).locator('.reading')).toHaveText('0')
    await expect(after.locator('.change').filter({ hasText: '速度' }).locator('.reading')).toHaveText('—')
    await expect(after.getByText('已清空', { exact: true })).toBeVisible()
    expect((await history.boundingBox())!.width).toBeGreaterThan(960)
    expect((await before.boundingBox())!.x).toBeLessThan((await after.boundingBox())!.x)
    await expect(history.locator('.changes')).toContainText('金麟绕')
    await expect(history.locator('.changes')).toContainText('临时技能')
    await expect(after.locator('.pet-columns')).toContainText('3500')
    await expect(after.locator('.pet-columns')).toContainText('1.250')
    await history.getByLabel('对比版本').selectOption('2')
    await expect(history.locator('.changes')).not.toContainText('临时技能')
    await history.getByRole('button', { name: '最近两版' }).press('Enter')
    await expect(history.getByLabel('起始版本')).toHaveValue('3')
    await expect(history.getByLabel('起始版本')).toBeFocused()
    await expect(history.getByLabel('对比版本')).toHaveValue('4')
    await expect(history.getByText('所选版本没有差异。')).toBeVisible()
    expect(await history.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
})

test('failed PNG encoding keeps the preview and allows a fresh download', async ({ page }) => {
    await mockCharacters(page, [
        {
            draft: {
                id: 'p1',
                name: '青竹',
                server: '',
                school: '龙宫',
                level: 100,
                metrics: [],
                equipment: [],
                pets: [],
            },
            revision: 1,
            savedAt: '2026-12-19T10:00:00Z',
        },
    ])
    const section = await openRoster(page)
    await chooseProfileAction(section, '分享档案')
    const share = page.getByRole('dialog', { name: '分享角色档案' })
    const download = share.getByRole('button', { name: '下载 PNG' })
    await expect(share.locator('canvas')).toBeVisible()
    await page.context().route('**/*profile-png.worker*', (route) => route.abort(), { times: 1 })
    await download.press('Enter')
    await expect(share.getByRole('status')).toContainText('无法生成图片')
    await expect(share.locator('canvas')).toBeVisible()
    const saved = page.waitForEvent('download')
    await download.press('Enter')
    expect((await saved).suggestedFilename()).toBe('aye-character.png')
})

test('sharing exports the reviewed PNG, excludes private fields and permits clipboard retry', async ({
    page,
}, info) => {
    await mockCharacters(page, [
        {
            revision: 1,
            savedAt: '2026-11-02T10:00:00Z',
            draft: {
                id: 'private-role',
                gameId: '98765432',
                guild: '私人帮派',
                name: '清溪',
                server: '测试区服',
                school: '',
                level: 120,
                metrics: [
                    { group: 'attributes', name: '防御', value: 420 },
                    { group: 'attributes', name: '人物经验', value: 22740921 },
                    { group: 'attributes', name: '升级所需经验', value: 14142174 },
                    { group: 'training', name: '攻击修炼', value: 8 },
                    { group: 'school-skills', name: '为官之道', value: 125 },
                ],
                equipment: [
                    { name: '旧戒指', slot: 'ring', details: '' },
                    { name: '未穿戴', details: '' },
                    {
                        name: '芙蓉戒',
                        slot: 'ring',
                        details: '私人备注\n钟灵石：回春之术(4级)\n特效加成：治疗+4\n精炼：5\n备注：私人记录',
                    },
                    {
                        name: '兽王腰带',
                        slot: 'belt',
                        details:
                            '防御：+45\n特效：愤怒\n属性：[{"label":"防御","group":"melt","value":"+1"},{"label":"私人","group":"extra","value":"98765432"}]',
                    },
                ],
                pets: [{ name: '小青', skills: ['夜战'], details: '不要分享', portrait: 'pet-2001' }],
            },
        },
    ])
    await page.addInitScript(() => {
        const drawn = new WeakMap<HTMLCanvasElement, string[]>()
        const original = CanvasRenderingContext2D.prototype.fillText
        CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
            const lines = drawn.get(this.canvas) ?? []
            lines.push(text)
            drawn.set(this.canvas, lines)
            this.canvas.dataset.drawn = lines.join(' ')
            original.call(this, text, x, y)
        }
        let attempts = 0
        Object.defineProperty(navigator, 'clipboard', {
            value: {
                async write([item]: ClipboardItem[]) {
                    if (++attempts === 1) throw new Error('denied')
                    const png = await item.getType('image/png')
                    const canvas = document.querySelector<HTMLCanvasElement>('.preview canvas')!
                    const expected = new Uint8Array(await (await fetch(canvas.toDataURL())).arrayBuffer())
                    const bytes = new Uint8Array(await png.arrayBuffer())
                    if (bytes.length !== expected.length || bytes.some((value, i) => value !== expected[i]))
                        throw new Error('stale image')
                },
            },
        })
    })
    const section = await openRoster(page)
    const share = page.getByRole('dialog', { name: '分享角色档案' })
    const pngJobs: string[] = []
    page.on('worker', (worker) => {
        if (worker.url().includes('profile-png.worker')) pngJobs.push(worker.url())
    })
    await chooseProfileAction(section, '分享档案')
    const preview = share.locator('canvas')
    await expect(share.getByRole('img', { name: '角色长图预览' })).toContainClass('is-raised')
    await expect(preview).toHaveAttribute('data-drawn', /角色属性.*2274万.*1414万.*师门技能.*人物修炼/)
    await expect(preview).toHaveAttribute(
        'data-drawn',
        /兽王腰带.*熔炼.*防御 \+1.*愤怒.*芙蓉戒.*回春之术\(4级\).*小青.*夜战/,
    )
    await expect(preview).not.toHaveAttribute('data-drawn', /特效加成|治疗\+4/)
    const width = (await preview.boundingBox())!.width
    await share.getByRole('button', { name: '放大预览' }).click()
    await expect.poll(async () => (await preview.boundingBox())!.width).toBeGreaterThan(width)
    await share.getByRole('button', { name: '适应宽度' }).click()
    await expect.poll(async () => (await preview.boundingBox())!.width).toBe(width)
    await expect(preview).not.toHaveAttribute(
        'data-drawn',
        /测试区服|private-role|98765432|私人|不要分享|pet-2001|旧戒指|未穿戴/,
    )
    await share.getByRole('checkbox').check()
    await expect(preview).toHaveAttribute('data-drawn', /测试区服/)
    await expect(preview).not.toHaveAttribute('data-drawn', /private-role|98765432|私人|不要分享|pet-2001/)
    const copy = share.getByRole('button', { name: '复制图片' })
    expect(pngJobs).toHaveLength(0)
    await share.screenshot({ path: info.outputPath('share-wide.png') })
    await page.setViewportSize(minimumViewport)
    await copy.click()
    await expect(share.getByRole('status')).toContainText('未能复制')
    await copy.click()
    await expect(share.getByRole('status')).toContainText('已复制')
    await share.screenshot({ path: info.outputPath('share-minimum.png') })
    const download = page.waitForEvent('download')
    await share.getByRole('button', { name: '下载 PNG' }).click()
    expect((await download).suggestedFilename()).toBe('aye-character.png')
    expect(pngJobs).toHaveLength(1)
    await share.press('Escape')
    await chooseProfileAction(section, '分享档案')
    await expect(share.getByRole('checkbox')).not.toBeChecked()
    await expect(preview).toHaveAttribute('data-drawn', /清溪/)
    await expect(preview).not.toHaveAttribute('data-drawn', /测试区服/)
    await copy.click()
    await expect(share.getByRole('status')).toContainText('已复制')
    expect(pngJobs).toHaveLength(2)
})
