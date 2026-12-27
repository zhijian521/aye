import { expect, test, type Locator, type Page } from '@playwright/test'
import type {
    CharacterDraft,
    CharacterProfile,
    WarehouseItem,
    WarehouseTransfers,
} from '../../app/src/contracts/characters'
import type { AccountEntry } from '../../app/src/contracts/economy'
import { minimumViewport, compactViewport, standardViewport } from './fixtures/desktop-viewport'

const ring = { name: '芙蓉戒', slot: 'ring', level: 80, details: '伤害：+17\n附加：伤害+8\n精炼：3\n制造者：云间' }
const pet = {
    name: '归岚',
    level: 136,
    portrait: 'pet-2477',
    skills: ['吸血', '必杀', '连击', '风驰电掣'],
    details:
        '气血：346/1500/1773\n魔法：99／773\n攻击：2044\n防御：727\n速度：787\n法伤：744\n法防：743\n体质：171\n魔力：170\n力量：982\n耐力：170\n敏捷：168\n潜能：0\n攻击资质：1440\n防御资质：1440\n体力资质：6060\n法力资质：2340\n速度资质：1320\n躲闪资质：1320\n成长：1.202\n寿命：244\n参战等级：65\n经验：3789/85000\n忠诚：100\n五行：水',
}
const gear = [
    ring,
    ...[
        'helmet',
        'armor',
        'belt',
        'shoes',
        'weapon',
        'necklace',
        'earring',
        'bracelet',
        'pendant',
        'jade-yin',
        'jade-yang',
    ].map((slot, i) => ({
        slot,
        name: [
            '黑魔冠',
            '夜魔披风',
            '兽王腰带',
            '平步青云',
            '鱼肠',
            '七彩玲珑',
            '明月珰',
            '金麟绕',
            '翠玉佩',
            '上古玉魄·阴',
            '上古玉魄·阳',
        ][i],
        details: '耐久度：320',
    })),
]
function stock(id: string): WarehouseItem {
    return {
        id,
        revision: 1,
        group: 'equipment',
        server: '大雁塔',
        asset: { ...ring, details: '伤害：+22\n备注：备用' },
    }
}

async function open(page: Page, count = 1) {
    const items: WarehouseItem[] = [stock('spare')]
    const sales: AccountEntry[] = [
        {
            id: 'sold',
            day: '2026-12-16',
            category: '装备交易',
            direction: 'income',
            currency: 'cny',
            name: ring.name,
            channel: '藏宝阁',
            note: '',
            amount: 8000,
            fee: 400,
            warehouse: stock('gone'),
        },
    ]
    const profiles: CharacterProfile[] = Array.from({ length: count }, (_, i) => ({
        revision: 1,
        savedAt: '2026-12-14',
        draft: {
            id: 'role' + i,
            name: ['远山', '临风', '千帆', '归岚', '青竹', '花间'][i],
            server: '大雁塔',
            level: 129,
            school: '龙宫',
            metrics: [],
            equipment: gear,
            pets: [{ ...pet, name: i ? '小灵兽' + i : '归岚', portrait: i ? undefined : pet.portrait }],
        },
    }))
    const moves: WarehouseTransfers[] = []
    type Request = {
        items?: WarehouseItem[]
        remove?: boolean
        entry?: AccountEntry
        draft?: CharacterDraft
        transfers?: WarehouseTransfers
    }
    await page.exposeFunction('warehouseTestInvoke', (cmd: string, request: Request = {}) => {
        if (cmd === 'list_characters') return profiles
        if (cmd === 'list_warehouse_assets') return items
        if (cmd === 'list_account_entries') return sales
        if (cmd === 'list_point_cards') return { roles: [], sessions: [], unitCoins: 15000 }
        if (cmd === 'change_warehouse_assets') {
            for (const item of request.items!) {
                const index = items.findIndex((i) => i.id === item.id)
                if (index >= 0) items.splice(index, 1)
                if (!request.remove) items.unshift(item)
            }
        }
        if (cmd === 'record_account_entry') {
            const entry = request.entry!
            const index = items.findIndex((i) => i.id === entry.warehouse?.id)
            expect(index).toBeGreaterThanOrEqual(0)
            items.splice(index, 1)
            sales.unshift(entry)
        }
        if (cmd === 'save_character') {
            const current = profiles.find((p) => p.draft.id === request.draft?.id)!
            const transfer = request.transfers!
            moves.push(transfer)
            for (const { id } of transfer.take)
                items.splice(
                    items.findIndex((item) => item.id === id),
                    1,
                )
            for (const { group, index } of transfer.put)
                items.unshift({
                    id: 'returned' + items.length,
                    revision: 1,
                    group,
                    server: current.draft.server,
                    asset: current.draft[group][index],
                })
            current.revision++
            current.draft = request.draft!
            return current
        }
        if (cmd === 'recognize_screenshot')
            return {
                engine: 'mock',
                language: 'zh-Hans-CN',
                width: 600,
                height: 800,
                lines: [
                    '上古玉魄阳',
                    '穿刺等级+7',
                    '奇袭法术+0.5%',
                    '耐久度188',
                    '灵尘等级3',
                    '物理暴击等级+8［+18]',
                    '速度+6［+13.5]',
                    '奇袭特技：空]',
                ].map((text, i) => ({ text, id: String(i), bounds: { x: 10, y: 8 + i * 40, width: 86, height: 28 } })),
            }
        return []
    })
    await page.addInitScript(() => {
        const host = window as unknown as { warehouseTestInvoke: (cmd: string, payload: unknown) => unknown }
        Object.assign(window, {
            isTauri: true,
            __TAURI_INTERNALS__: {
                metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
                transformCallback: () => 1,
                invoke: (cmd: string, payload: unknown) => host.warehouseTestInvoke(cmd, payload),
            },
            __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
        })
    })
    await page.goto('/')
    await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '梦幻助手' }).click()
    const nav = page.getByRole('navigation', { name: '梦幻助手二级导航' })
    await nav.getByRole('button', { name: '仓库' }).press('Enter')
    const region = page.getByRole('region', { name: '仓库', exact: true })
    await expect(region.getByRole('radio', { name: '装备 ' + (count * 12 + 2) })).toBeChecked()
    return { items, sales, region, profiles, moves }
}

async function checkEditorLayout(dialog: Locator) {
    await expect(dialog).toBeInViewport({ ratio: 1 })
    const left = (await dialog.locator('.capture-column').boundingBox())!
    const right = (await dialog.locator('.asset-panel').boundingBox())!
    expect((await dialog.boundingBox())!.width).toBe(800)
    expect(left.width).toBe(right.width)
    expect(left.height).toBe(right.height)
    expect(right.x - left.x - left.width).toBe(16)
    await expect(dialog.getByRole('button', { name: /保存入仓|保存角色档案/ })).toBeInViewport()
}

test('warehouse separates duplicates, keeps visible pages in bounds and previews gear and pets', async ({
    page,
}, info) => {
    const { region } = await open(page, 6)
    const types = region.getByRole('radiogroup', { name: '仓库分类' })
    await expect(types.getByRole('radio')).toHaveCount(2)
    for (const size of [minimumViewport, compactViewport, standardViewport, { width: 1560, height: 960 }]) {
        await page.setViewportSize(size)
        await expect(region.locator('.piece').first()).toBeVisible()
        await expect
            .poll(() =>
                region
                    .locator('.grid')
                    .evaluate((el) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1),
            )
            .toBeTruthy()
        await expect(region.getByRole('button', { name: '下一页' })).toBeInViewport()
        const group = await types.boundingBox()
        const add = await region.getByRole('button', { name: '装备入仓' }).boundingBox()
        expect(add!.x - group!.x - group!.width).toBeGreaterThanOrEqual(0)
        expect(add!.x - group!.x - group!.width).toBeLessThanOrEqual(16)
        expect(Math.abs(group!.y + group!.height / 2 - add!.y - add!.height / 2)).toBeLessThan(2)
        await expect
            .poll(() => region.getByRole('navigation', { name: '仓库分页' }).evaluate((el) => el.clientHeight))
            .toBeLessThan(40)
        await page.screenshot({ path: info.outputPath('warehouse-' + size.width + '.png') })
    }
    await region.getByRole('button', { name: '下一页' }).click()
    await expect(region.getByRole('button', { name: /芙蓉戒 · 已售出/ })).toBeVisible()
    await region.getByLabel('装备部位').selectOption('ring')
    await expect(region.locator('.piece')).toHaveCount(8)
    await region.getByRole('radio', { name: '已穿戴' }).press('Space')
    await region.getByRole('searchbox').fill('远山')
    const first = region.getByRole('button', { name: /芙蓉戒 · 已穿戴 · 远山/ })
    await first.focus()
    await expect(page.getByRole('tooltip')).toContainText('云间')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('tooltip')).toHaveCount(0)
    await region.getByRole('searchbox').fill('不存在')
    await region.getByRole('button', { name: '清除筛选' }).press('Enter')
    await expect(region.getByRole('searchbox')).toBeFocused()
    await page.evaluate(() => Object.assign(document.documentElement.dataset, { ayeTheme: 'cocoa', ayeMode: 'dark' }))
    await page.setViewportSize(standardViewport)
    await first.hover()
    await expect(page.getByRole('tooltip')).toContainText('大雁塔')
    await page.screenshot({ path: info.outputPath('warehouse-gear.png') })
    const beforeSwitch = await types.boundingBox()
    await region.getByRole('radio', { name: '召唤兽 6' }).press('Space')
    expect(await types.boundingBox()).toEqual(beforeSwitch)
    await region.getByRole('searchbox').fill('龙鲤')
    await expect(region.locator('.piece')).toHaveCount(1)
    await expect(region.getByRole('button', { name: /归岚 · 已携带/ })).toBeVisible()
    await region.getByRole('searchbox').fill('必杀')
    await expect(region.locator('.piece')).toHaveCount(6)
    await region.getByRole('searchbox').clear()
    await region.getByRole('button', { name: /归岚 · 已携带/ }).hover()
    await expect(page.getByRole('tooltip')).toContainText('必杀')
    await expect(page.getByRole('tooltip')).toContainText('1440')
    const tip = page.getByRole('tooltip')
    await expect(tip.locator('.identity')).toContainText('归岚')
    await expect(tip.locator('.identity small')).toHaveText('龙鲤')
    await expect(tip.locator('.identity img')).toBeVisible()
    await expect(tip.locator('.pet-status dt')).toHaveText(['等级', '参战等级', '寿命', '五行'])
    await expect(tip.locator('.pet-status dd')).toHaveText(['136', '65', '244', '水'])
    await expect(tip.locator('.pet-columns dd').first()).toHaveText('1773')
    await expect(tip.locator('.pet-columns dd').nth(1)).toHaveText('773')
    await expect(tip).not.toContainText(/经验|3789|忠诚|346\/|99／/)
    await expect(tip.locator('.skills img').first()).toHaveCSS('width', '30px')
    expect(
        await tip.locator('.identity, .pet-status > div').evaluateAll(
            (cells) =>
                new Set(
                    cells.map((el) => {
                        const box = el.getBoundingClientRect()
                        return Math.round(box.y + box.height / 2)
                    }),
                ).size,
        ),
    ).toBe(1)
    await page.screenshot({ path: info.outputPath('warehouse-pet.png') })
    await page.mouse.move(0, 0)
    await page.setViewportSize(minimumViewport)
    await page.evaluate(() => Object.assign(document.documentElement.dataset, { ayeTheme: 'bamboo', ayeMode: 'light' }))
    await region.getByRole('button', { name: /归岚 · 已携带/ }).focus()
    await expect(tip).toBeInViewport({ ratio: 1 })
    await expect(tip.locator('.pet-status')).toBeVisible()
    await page.screenshot({ path: info.outputPath('warehouse-pet-small.png') })
    await page.keyboard.press('Escape')
    await expect(tip).toBeHidden()
    await region.getByRole('button', { name: /归岚 · 已携带/ }).press('Enter')
    const detail = page.getByRole('dialog', { name: '归岚' })
    await expect(detail.locator('.pet-status dd')).toHaveText(['136', '65', '244', '水'])
    await expect(detail).not.toContainText(/忠诚|经验|346\/|99／/)
    await page.keyboard.press('Escape')
    await page.setViewportSize(standardViewport)
    await region.getByRole('button', { name: '召唤兽入仓' }).click()
    const editor = page.getByRole('dialog', { name: '召唤兽入仓' })
    await checkEditorLayout(editor)
    await expect(editor.getByLabel('忠诚')).toHaveCount(0)
    await editor.getByLabel('召唤兽名称 1').fill('持国巡守')
    await editor.getByLabel('召唤兽等级 1').fill('135')
    await page.screenshot({ path: info.outputPath('warehouse-pet-editor.png') })
    await editor.getByRole('button', { name: '保存入仓' }).click()
    await expect(region.getByRole('button', { name: /持国巡守 · 未携带/ })).toBeVisible()
})

test('warehouse OCR, editing, discard and sale use the selected asset snapshot', async ({ page }, info) => {
    await page.setViewportSize(minimumViewport)
    const { region, items, sales } = await open(page)
    const add = region.getByRole('button', { name: '装备入仓' })
    await add.click()
    const editor = page.getByRole('dialog', { name: '装备入仓' })
    await expect(editor.getByLabel('装备名称 1')).toBeFocused()
    await checkEditorLayout(editor)
    await editor.getByLabel('区服').fill('紫禁城')
    await page.screenshot({ path: info.outputPath('warehouse-editor.png') })
    const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1])
    await editor
        .locator('input[type=file]')
        .setInputFiles({ name: 'gear.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
    await expect(editor.getByLabel('装备名称 1')).toHaveValue('上古玉魄·阳')
    await expect(editor.getByLabel('装备部位')).toHaveValue('jade-yang')
    await editor.getByRole('button', { name: '保存入仓' }).click()
    const piece = region.getByRole('button', { name: /上古玉魄·阳 · 未穿戴 · 紫禁城/ })
    await piece.click()
    const edit = page.getByRole('dialog', { name: '修改装备' })
    await edit.getByLabel('备注').fill('测试')
    await edit.getByRole('button', { name: '保存', exact: true }).click()
    await expect(edit).toBeHidden()
    expect(items[0].revision).toBe(2)
    expect(items[0].asset.details).toContain('穿刺等级')
    await piece.click()
    await edit.getByLabel('装备名称 1').fill('草稿')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '放弃修改' }).click()
    await expect(edit).toBeHidden()
    await piece.click()
    await edit.getByRole('button', { name: '登记卖出' }).click()
    const sale = page.getByRole('dialog', { name: '新增收支流水' })
    await sale.getByLabel('总金额（手续费前）').fill('120.50')
    await sale.getByRole('button', { name: '保存记录' }).click()
    await region.getByRole('radio', { name: '已售出' }).press('Space')
    await expect(region.getByRole('button', { name: /上古玉魄·阳 · 已售出/ })).toBeVisible()
    expect(sales[0].warehouse?.asset.details).toContain('测试')
    expect(items).toHaveLength(1)
})

test('warehouse picker searches by species and skill and transfers the selected identical pet once', async ({
    page,
}) => {
    const { items, moves, profiles } = await open(page)
    items.push({ id: 'twin', group: 'pets', server: '大雁塔', revision: 3, asset: pet })
    await page
        .getByRole('navigation', { name: '梦幻助手二级导航' })
        .getByRole('button', { name: '角色档案', exact: true })
        .press('Enter')
    await page.getByRole('tab', { name: '召唤兽', exact: true }).click()
    await page.getByRole('button', { name: '添加召唤兽' }).press('Enter')
    const editor = page.getByRole('dialog', { name: /修改角色/ })
    await editor.getByRole('button', { name: '仓库' }).click()
    const picker = page.getByRole('dialog', { name: '仓库', exact: true })
    const search = picker.getByLabel('搜索图鉴')
    const match = picker.getByRole('button', { name: /归岚/ })
    await search.fill('龙鲤')
    await expect(match).toBeVisible()
    await search.fill('未学会的技能')
    await expect(match).toBeHidden()
    await search.fill('必杀')
    await match.press('Enter')
    await expect(editor.getByLabel('召唤兽名称 2')).toHaveValue('归岚')
    expect(moves).toHaveLength(0)
    await editor.getByRole('button', { name: '保存角色档案' }).click()
    await expect(editor).toBeHidden()
    expect(moves).toEqual([{ take: [{ id: 'twin', revision: 3, target: { group: 'pets', index: 1 } }], put: [] }])
    expect(profiles[0].draft.pets).toHaveLength(2)
    expect(items.map(({ id }) => id)).toEqual(['spare'])
})

test('warehouse only transfers items when saving a role and can return worn gear', async ({ page }) => {
    const { region, moves, profiles } = await open(page)
    await region.getByRole('button', { name: /芙蓉戒 · 已穿戴/ }).click()
    await page.getByRole('button', { name: '卸下入仓' }).click()
    await expect(region.getByRole('button', { name: /芙蓉戒 · 未穿戴/ })).toHaveCount(2)
    expect(moves[0]).toEqual({ take: [], put: [{ group: 'equipment', index: 0 }] })
    await page
        .getByRole('navigation', { name: '梦幻助手二级导航' })
        .getByRole('button', { name: '角色档案', exact: true })
        .press('Enter')
    await page.getByRole('tab', { name: '装备', exact: true }).click()
    await page.getByRole('button', { name: '录入戒指' }).click()
    const editor = page.getByRole('dialog', { name: /修改角色/ })
    await checkEditorLayout(editor)
    await editor.getByRole('button', { name: '仓库' }).click()
    await page
        .getByRole('dialog', { name: '仓库' })
        .getByRole('button', { name: /芙蓉戒/ })
        .last()
        .click()
    await expect(editor.getByLabel(/装备名称/)).toHaveValue('芙蓉戒')
    expect(moves).toHaveLength(1)
    await editor.getByRole('button', { name: '保存角色档案' }).click()
    await expect(editor).toBeHidden()
    expect(moves[1].take[0]).toMatchObject({ id: 'spare', revision: 1 })
    expect(profiles[0].draft.equipment.find((a) => a.slot === 'ring')?.details).toContain('备用')
})
