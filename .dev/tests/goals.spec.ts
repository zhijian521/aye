import { expect, test, type Locator, type Page } from '@playwright/test'
import { minimumViewport } from './fixtures/desktop-viewport'

import type { CharacterProfile } from '../../app/src/contracts/characters'
import type { GoalAdjustment, GoalDraft, GoalGrowthUpdate, GoalRecord } from '../../app/src/contracts/goals'
import { estimate } from '../../app/src/features/fantasy-assistant/goals/goal-resources'
import {
    characterProgress,
    comboProgress,
    goalProgress,
    parseHundredths,
} from '../../app/src/features/fantasy-assistant/goals/progress'

const profile = (id: string, level: number | null): CharacterProfile => ({
    draft: { id, name: `角色 ${id}`, server: '', school: '', level, metrics: [], equipment: [], pets: [] },
    revision: 1,
    savedAt: '2026-11-02T10:00:00Z',
})

test(
    'manual goal input is exact and a missing character metric never counts as zero or completed',
    { tag: '@logic' },
    () => {
        expect(parseHundredths('0.01')).toBe(1)
        expect(parseHundredths('-2.78')).toBe(-278)
        expect(parseHundredths('0')).toBeNull()
        expect(parseHundredths('1.002')).toBeNull()
        expect(parseHundredths('1e3')).toBeNull()
        const draft = {
            id: 'g',
            kind: 'character',
            name: '175级',
            memberIds: ['a', 'b'],
            target: 175,
            metric: null,
        } as const
        const goal = { ...draft, memberIds: [...draft.memberIds] }
        const unsure = characterProgress(goal, [profile('a', 175), profile('b', null), profile('new', 175)])
        expect(unsure).toMatchObject({ met: 1, applicable: 2, completed: false })
        expect(unsure.rows.map(({ id, state }) => [id, state])).toEqual([
            ['a', 'met'],
            ['b', 'unknown'],
        ])
        expect(characterProgress(goal, []).completed).toBe(false)
        expect(characterProgress(goal, [profile('a', 175), profile('b', 175)]).completed).toBe(true)
        expect(characterProgress(goal, [profile('a', 175), profile('b', 140)])).toMatchObject({ met: 1, percent: 90 })
        const combo = {
            ...goal,
            kind: 'combo' as const,
            items: [
                { characterId: 'a', metric: null, target: 175 },
                { characterId: 'b', metric: null, target: 175 },
            ],
        }
        expect(comboProgress(combo, [profile('a', 175), profile('b', 140)])).toMatchObject({ met: 1, percent: 50 })
    },
)

test('only applicable schools count towards a school-skill goal', { tag: '@logic' }, () => {
    const characters = [profile('a', 175), profile('b', 175), profile('c', 175)]
    characters[0].draft.school = '大唐官府'
    characters[1].draft.school = '大唐官府'
    characters[2].draft.school = '方寸山'
    const metric = { group: 'school-skills', name: '无双一击' } as const
    characters[0].draft.metrics.push({ ...metric, value: 175 })
    const draft = { id: 'g', kind: 'character', name: '师门', memberIds: ['a', 'b', 'c'], target: 175, metric } as const
    const goal = characterProgress({ ...draft, memberIds: [...draft.memberIds] }, characters)
    expect(goal).toMatchObject({ met: 1, applicable: 2, completed: false, percent: 50 })
    expect(goal.rows.map((row) => row.state)).toEqual(['met', 'unknown', 'inactive'])
})

test('resource estimates count shared targets once and omit unknown levels', { tag: '@logic' }, () => {
    const recorded = profile('a', 129)
    const unknown = profile('b', 129)
    const metric = { group: 'life-skills', name: '强身术' } as const
    recorded.draft.metrics = [{ ...metric, value: 100 }]
    const entry = (target: number) =>
        goalProgress(
            {
                draft: { id: String(target), name: '强身', kind: 'character', memberIds: ['a', 'b'], metric, target },
                progressHundredths: 0,
                adjustments: [],
            },
            [recorded, unknown],
        )
    const low = entry(110)
    const high = entry(120)
    const total = estimate([low, high])
    expect(total).toMatchObject({ missing: 1, totals: { spentContribution: 2210, money: 3853295 } })
    expect(estimate([high])).toEqual(total)
    const assigned = new Map<string, number>()
    const first = estimate([low], assigned)
    const next = estimate([high], assigned)
    expect(first.totals.money + next.totals.money).toBe(total.totals.money)
})

const roleGoal = (
    id: string,
    target: number,
    metric: Extract<GoalDraft, { kind: 'character' }>['metric'] = null,
): GoalRecord => ({
    draft: { id, name: id, kind: 'character', memberIds: ['a'], metric, target },
    progressHundredths: 0,
    adjustments: [],
})

test('out-of-range goals do not suppress overlapping calculable goals', () => {
    const profiles = [profile('a', 150)]
    const low = goalProgress(roleGoal('可试算', 175), profiles)
    const high = goalProgress(roleGoal('超出范围', 180), profiles)
    const total = estimate([high, low])
    expect(total).toMatchObject({ unsupported: 1, totals: { experience: 8327713805 } })
    const allocated = new Map<string, number>()
    expect(estimate([high], allocated)).toMatchObject({ unsupported: 1, totals: { experience: 0 } })
    expect(estimate([low], allocated).totals).toEqual(total.totals)
})

async function openGoals(
    page: Page,
    characters = [profile('a', 175), profile('b', null)],
    goals: GoalRecord[] = [],
    view: 'cards' | 'default' = 'cards',
) {
    const history = new Map(characters.map((p) => [p.draft.id, [structuredClone(p)]]))
    const attempts: GoalGrowthUpdate[][] = []
    await page.exposeFunction(
        'goalTestInvoke',
        (
            command: string,
            payload: {
                id?: string
                updates?: GoalGrowthUpdate[]
                goalId?: string
                draft?: GoalDraft
                adjustment?: GoalAdjustment
                adjustmentId?: string
            } = {},
        ) => {
            if (command === 'list_goals') return goals
            if (command === 'list_characters') return characters
            if (command === 'create_goal' && payload.draft) {
                const goal = { draft: payload.draft, progressHundredths: 0, adjustments: [] }
                goals.unshift(goal)
                return goal
            }
            if (command === 'edit_goal' && payload.draft) {
                const goal = goals.find((g) => g.draft.id === payload.draft?.id)!
                goal.draft = payload.draft
                return goal
            }
            const record = goals.find((g) => g.draft.id === payload.goalId)
            if (command === 'list_character_history' && payload.id) return history.get(payload.id)
            if (command === 'update_goal_progress' && record && payload.updates) {
                attempts.push(payload.updates)
                if (attempts.length === 1) throw new Error('storage-unavailable')
                return payload.updates.map(({ characterId, changes }) => {
                    const role = characters.find((p) => p.draft.id === characterId)!
                    for (const { value, metric } of changes) {
                        if (!metric) role.draft.level = value
                        else {
                            const row = role.draft.metrics.find(
                                (r) => r.group === metric.group && r.name === metric.name,
                            )
                            if (row) row.value = value
                            else role.draft.metrics.push({ ...metric, value })
                        }
                    }
                    role.revision++
                    history.get(characterId)!.unshift(structuredClone(role))
                    return role
                })
            }
            if (command === 'adjust_goal' && payload.adjustment && record) {
                record.adjustments.unshift(payload.adjustment)
                record.progressHundredths += payload.adjustment.deltaHundredths
                return record
            }
            if (command === 'remove_goal_adjustment' && record) {
                record.adjustments = record.adjustments.filter(({ id }) => id !== payload.adjustmentId)
                record.progressHundredths = record.adjustments.reduce((total, row) => total + row.deltaHundredths, 0)
                return record
            }
            return []
        },
    )
    await page.addInitScript(() => {
        const host = window as unknown as { goalTestInvoke: (command: string, payload: unknown) => Promise<unknown> }
        Object.assign(window, {
            isTauri: true,
            __TAURI_INTERNALS__: {
                metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
                transformCallback: () => 1,
                invoke: (command: string, payload: unknown) => host.goalTestInvoke(command, payload),
            },
            __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
        })
    })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    const title = /^(养成目标|Progress goals)$/
    await page
        .getByRole('navigation', { name: /^(一级导航|Main navigation)$/ })
        .getByRole('button', { name: /^(梦幻助手|Fantasy Assistant)$/ })
        .click()
    await page
        .getByRole('navigation', { name: /^(梦幻助手二级导航|Fantasy Assistant navigation)$/ })
        .getByRole('button', { name: title })
        .press('Enter')
    const section = page.getByRole('region', { name: title })
    if (view === 'cards') await section.getByRole('radio', { name: /^(卡片视图|Card view)$/ }).press('Space')
    return { section, goals, attempts }
}

async function expectCentered(dialog: Locator) {
    await expect(dialog).toBeVisible()
    const { left, top, width, height, viewportWidth, viewportHeight } = await dialog.evaluate((element) => {
        const { left, top, width, height } = element.getBoundingClientRect()
        return { left, top, width, height, viewportWidth: innerWidth, viewportHeight: innerHeight }
    })
    expect(left).toBeGreaterThan(0)
    expect(top).toBeGreaterThan(0)
    expect(Math.abs(left * 2 + width - viewportWidth)).toBeLessThanOrEqual(2)
    expect(Math.abs(top * 2 + height - viewportHeight)).toBeLessThanOrEqual(2)
}

test('resource backfill focuses the exact missing calculable field', async ({ page }) => {
    const unknown = { group: 'attributes', name: '气血' } as const
    const strength = { group: 'life-skills', name: '强身术' } as const
    const { section } = await openGoals(
        page,
        [profile('a', 150)],
        [
            roleGoal('气血目标', 100, unknown),
            {
                draft: {
                    id: 'combo',
                    name: '组合试算',
                    kind: 'combo',
                    memberIds: ['a'],
                    items: [
                        { characterId: 'a', metric: unknown, target: 100 },
                        { characterId: 'a', metric: strength, target: 120 },
                    ],
                },
                progressHundredths: 0,
                adjustments: [],
            },
        ],
    )
    await section.getByRole('button', { name: '补录当前值' }).click()
    const dialog = page.getByRole('dialog', { name: '更新养成' })
    await expect(dialog).toHaveAccessibleDescription('组合试算')
    await expect(dialog.getByRole('textbox', { name: '角色 a的强身术新值' })).toBeFocused()
    await page.keyboard.press('Escape')
    await section
        .getByRole('article')
        .filter({ hasText: '组合试算' })
        .getByRole('button', { name: '补录', exact: true })
        .press('Enter')
    await expect(dialog.getByRole('textbox', { name: '角色 a的强身术新值' })).toBeFocused()
})

test('goal table and cards share local illustrations for metrics, custom fields and saved goals', async ({ page }) => {
    const goals = [
        roleGoal('本周计划', 4, { group: 'attributes', name: '乾元丹' }),
        ...['抗法修炼', '防御修炼', '攻击修炼', '法术修炼', '猎术修炼'].map((name) =>
            roleGoal(name, 10, { group: 'training', name }),
        ),
        roleGoal('冥想', 100, { group: 'life-skills', name: '冥想' }),
        roleGoal('强身术', 120, { group: 'life-skills', name: '强身术' }),
        roleGoal('自定义属性', 10, { group: 'attributes', name: '自定义属性' }),
        roleGoal('控制力', 10, { group: 'pet-training', name: '攻击控制力' }),
        roleGoal('升级', 175),
        roleGoal('另一个名字', 6, { group: 'attributes', name: '乾元丹' }),
    ]
    const { section } = await openGoals(page, [profile('a', 129)], goals, 'default')
    async function icons(container: Locator) {
        const symbols = container.locator('img.symbol[alt=""]')
        await expect(symbols).toHaveCount(goals.length)
        return symbols.evaluateAll((nodes) =>
            Promise.all(
                nodes.map(async (node) => {
                    const image = node as HTMLImageElement
                    await image.decode()
                    return image.currentSrc
                }),
            ),
        )
    }
    const table = await icons(section.getByRole('table'))
    expect(table.every((url) => /\.svg(?:\?|$)|^data:image\/svg\+xml/.test(url))).toBe(true)
    expect(new Set(table).size).toBe(goals.length - 1)
    expect(table.at(-1)).toBe(table[0])
    await section.getByRole('radio', { name: '卡片视图' }).press('Space')
    expect(await icons(section.getByRole('article'))).toEqual(table)
})

test('compact goal cards and two-column dialogs fit the minimum desktop window', async ({ page }) => {
    await page.setViewportSize(minimumViewport)
    const metric = { group: 'life-skills', name: '强身术' } as const
    const roles = ['a', 'b', 'c', 'd', 'e'].map((id) => {
        const role = profile(id, 129)
        role.draft.metrics.push({ ...metric, value: 100 })
        return role
    })
    const records: GoalRecord[] = [110, 120, 130].map((target) => ({
        draft: {
            id: String(target),
            name: '强身术 · ' + target,
            kind: 'character',
            memberIds: roles.map((p) => p.draft.id),
            target,
            metric,
        },
        progressHundredths: 0,
        adjustments: [],
    }))
    const { section } = await openGoals(page, roles, records, 'default')
    const matrix = section.locator('.matrix')
    await expect(matrix).toHaveClass(/is-raised/)
    await expect(matrix).toHaveCSS('border-radius', '14px')
    const face = await matrix.evaluate((el) => getComputedStyle(el).backgroundColor)
    await expect(matrix.locator('tbody th').first()).toHaveCSS('background-color', face)
    const icons = section.locator('.summary-resources img')
    await expect(icons).toHaveCount(4)
    await icons.evaluateAll((images) => Promise.all(images.map((image) => (image as HTMLImageElement).decode())))
    const details = section.getByRole('button', { name: '资源明细', exact: true })
    await details.press('Enter')
    const resources = page.getByRole('dialog', { name: '资源明细' })
    await expectCentered(resources)
    expect((await resources.boundingBox())!.width).toBeGreaterThan(960)
    const sameRow = (items: Locator) =>
        items.evaluateAll(
            (elements) =>
                new Set(elements.slice(0, 2).map((element) => element.getBoundingClientRect().top)).size === 1,
        )
    const breakdown = resources.locator('.breakdown')
    await expect(breakdown).toHaveCount(5)
    expect(await sameRow(breakdown)).toBe(true)
    const rules = resources.getByRole('button', { name: '试算规则' })
    await expect(rules).toHaveAttribute('aria-expanded', 'false')
    await rules.click()
    await expect(resources.getByText(/同一角色的同一项目/)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(details).toBeFocused()

    await section.getByRole('radio', { name: '卡片视图' }).check()
    const cards = section.getByRole('article')
    await expect(cards).toHaveCount(3)
    await expect(cards.first()).toHaveClass(/is-raised/)
    await expect(cards.first()).toHaveCSS('background-color', face)
    await expect(cards.first()).toHaveCSS('border-radius', '14px')
    await page.evaluate(() => document.fonts.ready)
    const sizes = await cards.evaluateAll((nodes) =>
        nodes.map((node) => ({
            top: node.getBoundingClientRect().top,
            height: node.clientHeight,
            overflow: node.scrollWidth > node.clientWidth,
        })),
    )
    expect(sizes.every((size) => size.top === sizes[0].top && size.height < 300 && !size.overflow)).toBe(true)
    const trigger = cards.first().getByRole('button', { name: '强身术 · 110', exact: true })
    await trigger.press('Enter')
    const growth = page.getByRole('dialog', { name: '更新养成' })
    await expectCentered(growth)
    expect((await growth.boundingBox())!.width).toBeGreaterThan(900)
    const members = growth.getByRole('group', { name: /^角色 / })
    await expect(members).toHaveCount(5)
    expect(await sameRow(members)).toBe(true)
    const remove = growth.getByRole('button', { name: '删除目标' })
    await remove.click()
    const confirm = page.getByRole('dialog', { name: '删除目标' })
    await expect(confirm.getByRole('button', { name: '取消' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(remove).toBeFocused()
    await growth.getByRole('button', { name: '取消' }).click()
    await expect(trigger).toBeFocused()
    await expect(cards).toHaveCount(3)
})

test('large English estimates keep their exact amounts in the breakdown', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('aye.settings.language', 'en-US'))
    const { section } = await openGoals(page, [profile('a', 150)], [roleGoal('Level 175', 175)])
    const xp = section.getByRole('button', { name: /Character XP 8\.33B/ })
    await expect(xp.getByTitle('8,327,713,805')).toBeVisible()
    await xp.click()
    const details = page.getByRole('dialog', { name: 'Resource details' })
    await expect(details.getByText('8,327,713,805', { exact: true })).toHaveCount(2)
})

test('discard confirmation preserves input and restores focus from centered goal forms', async ({ page }) => {
    const { section } = await openGoals(page, [profile('a', 150)], [roleGoal('等级目标', 175)])
    const trigger = section.getByRole('button', { name: '新增目标' })
    await trigger.click()
    const editor = page.getByRole('dialog', { name: '新增目标' })
    const name = editor.getByLabel('目标名称')
    await name.fill('尚未保存的目标')
    await page.keyboard.press('Escape')
    const confirm = page.getByRole('dialog', { name: '放弃未保存的修改？' })
    await expectCentered(confirm)
    await expect(confirm.getByRole('button', { name: '取消' })).toBeFocused()
    await confirm.getByRole('button', { name: '取消' }).click()
    await expect(name).toBeFocused()
    await expect(name).toHaveValue('尚未保存的目标')
    await editor.getByRole('button', { name: '关闭弹窗' }).click()
    await confirm.getByRole('button', { name: '放弃修改' }).click()
    await expect(editor).toBeHidden()
    await expect(trigger).toBeFocused()

    await section.getByRole('button', { name: '更新养成' }).first().click()
    const growth = page.getByRole('dialog', { name: '更新养成' })
    await growth.getByRole('textbox', { name: '角色 a的等级新值' }).fill('160')
    await growth.getByRole('button', { name: '取消' }).click()
    await expect(confirm).toBeVisible()
    await confirm.getByRole('button', { name: '放弃修改' }).click()
    await expect(growth).toBeHidden()
})

test('combo copy maps school skills by slot and preserves existing targets', async ({ page }) => {
    const characters = [profile('a', 150), profile('b', 149)]
    characters[0].draft.school = '大唐官府'
    characters[1].draft.school = '方寸山'
    const records: GoalRecord[] = [
        {
            draft: {
                id: 'team',
                name: '跨门派目标',
                kind: 'combo',
                memberIds: ['a', 'b'],
                items: [
                    { characterId: 'a', metric: { group: 'school-skills', name: '无双一击' }, target: 120 },
                    { characterId: 'a', metric: null, target: 155 },
                    { characterId: 'b', metric: null, target: 150 },
                ],
            },
            progressHundredths: 0,
            adjustments: [],
        },
    ]
    const { section } = await openGoals(page, characters, records)
    await section.getByRole('button', { name: '更新养成' }).first().click()
    await page.getByRole('dialog', { name: '更新养成' }).getByRole('button', { name: '修改目标' }).click()
    const editor = page.getByRole('dialog', { name: '修改目标' })
    await editor.getByRole('button', { name: '补充到其他角色' }).click()
    await editor.getByRole('radio', { name: '角色 b' }).click()
    await expect(editor.getByLabel('养成项目 2')).toHaveValue('school-skills:磬龙灭法')
    await expect(editor.getByLabel('目标值 2')).toHaveValue('120')
    await expect(editor.getByLabel('目标值 1')).toHaveValue('150')
    await editor.getByRole('button', { name: '保存目标' }).click()
    await expect(editor).toBeHidden()
    expect(records[0].draft).toMatchObject({
        items: expect.arrayContaining([
            { characterId: 'b', metric: { group: 'school-skills', name: '磬龙灭法' }, target: 120 },
            { characterId: 'b', metric: null, target: 150 },
        ]),
    })
})

test('global history combines manual logs and opens character comparisons', async ({ page }) => {
    const funds = (id: string, occurredOn: string): GoalRecord => ({
        draft: { id, name: id, kind: 'manual', category: 'money', memberIds: [], unit: '万', targetHundredths: 1000 },
        progressHundredths: 200,
        adjustments: [{ id: 'first', deltaHundredths: 200, note: '', occurredOn }],
    })
    const { section } = await openGoals(
        page,
        [profile('a', 150)],
        [funds('修炼基金', '2026-12-10'), funds('装备基金', '2026-12-15')],
    )
    const trigger = section.getByRole('button', { name: '历史记录', exact: true })
    await trigger.click()
    const history = page.getByRole('dialog', { name: '历史记录', exact: true })
    await expectCentered(history)
    const rows = history.getByRole('listitem')
    await expect(rows).toHaveCount(2)
    await expect(rows.first()).toContainText('装备基金')
    await expect(rows.first()).toContainText('0 → 2 万')
    await expect(rows.last()).toContainText('修炼基金')
    await history.getByRole('radio', { name: '成长记录' }).click()
    await expect(history.getByRole('combobox').first()).toHaveValue('a')
    await expect(history.getByText('角色 a · 150 级')).toBeVisible()
    await expect(history.locator('details[open]')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
})

test('goals use centered dialogs and switch between two views with a responsive default', async ({ page }) => {
    const strong = { group: 'life-skills', name: '强身术' } as const
    const attack = { group: 'training', name: '攻击修炼' } as const
    const a = profile('a', 129)
    const b = profile('b', 175)
    a.draft.metrics.push({ ...attack, value: 15 })
    b.draft.metrics.push({ ...strong, value: 100 })
    const records: GoalRecord[] = [
        {
            draft: {
                id: 'a-goal',
                name: '第一队养成',
                kind: 'combo',
                memberIds: ['a'],
                items: [
                    { characterId: 'a', metric: attack, target: 20 },
                    { characterId: 'a', metric: strong, target: 120 },
                ],
            },
            progressHundredths: 0,
            adjustments: [],
        },
        {
            draft: {
                id: 'b-goal',
                name: '第二队养成',
                kind: 'character',
                memberIds: ['b'],
                metric: strong,
                target: 120,
            },
            progressHundredths: 0,
            adjustments: [],
        },
    ]
    await page.setViewportSize({ width: 1280, height: 900 })
    const { section } = await openGoals(page, [a, b], records, 'default')
    const matrix = section.getByRole('table')
    const views = section.getByRole('radiogroup', { name: '目标视图' })
    const tableView = views.getByRole('radio', { name: '表格视图' })
    const cardView = views.getByRole('radio', { name: '卡片视图' })
    await expect(views.getByRole('radio')).toHaveCount(2)
    await expect(tableView).toBeChecked()
    await expect(matrix.getByRole('row')).toHaveCount(3)
    const selector = matrix.getByRole('button', { name: '角色 a', exact: true })
    await selector.press('Enter')
    await expect(selector).toHaveAttribute('aria-pressed', 'true')
    await expect(matrix.getByRole('row')).toHaveCount(2)
    await expect(matrix.getByRole('row', { name: /第一队养成/ })).toBeVisible()
    await selector.press('Enter')

    const missing = section.getByRole('button', { name: '补录当前值' })
    await missing.press('Enter')
    const growth = page.getByRole('dialog', { name: '更新养成' })
    await expectCentered(growth)
    await expect(growth.getByRole('textbox', { name: '角色 a的强身术新值' })).toBeFocused()
    const details = growth.getByRole('button', { name: '资源明细' })
    await details.press('Enter')
    await expectCentered(page.getByRole('dialog', { name: '资源明细' }))
    await page.keyboard.press('Escape')
    await expect(details).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(missing).toBeFocused()

    await page.setViewportSize(minimumViewport)
    await expect(tableView).toBeChecked()
    await tableView.press('ArrowRight')
    await expect(cardView).toBeChecked()
    await expect(matrix).toHaveCount(0)
    await expect(section.getByRole('article')).toHaveCount(2)
    await missing.press('Enter')
    await expectCentered(growth)
    await page.keyboard.press('Escape')
    await expect(missing).toBeFocused()

    await cardView.press('ArrowLeft')
    await expect(tableView).toBeChecked()
    await expect(matrix).toBeVisible()
    await tableView.press('ArrowRight')
    await expect(cardView).toBeChecked()
    await page.setViewportSize({ width: 1280, height: 900 })
    await expect(cardView).toBeChecked()
    await expect(matrix).toHaveCount(0)
    await expect(section.getByRole('article')).toHaveCount(2)
})

test('five members fit the minimum window and single-step changes preview the remaining cost', async ({ page }) => {
    const metric = { group: 'life-skills', name: '强身术' } as const
    const characters = ['a', 'b', 'c', 'd', 'e'].map((id) => {
        const role = profile(id, 129)
        role.draft.school = '大唐官府'
        role.draft.metrics.push({ ...metric, value: id === 'a' ? 119 : 120 })
        return role
    })
    const records: GoalRecord[] = [
        {
            draft: {
                id: 'team',
                kind: 'character',
                name: '强身术',
                memberIds: characters.map((p) => p.draft.id),
                target: 120,
                metric,
            },
            progressHundredths: 0,
            adjustments: [],
        },
    ]
    const { section } = await openGoals(page, characters, records, 'default')
    const table = section.getByRole('table')
    await expect(table.getByText('辅助技能 · 120 级')).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    for (const width of [minimumViewport.width, 1280, 1440]) {
        await page.setViewportSize({ width, height: minimumViewport.height })
        expect(await table.evaluate((el) => el.scrollWidth <= el.parentElement!.clientWidth)).toBe(true)
        await expect(table.getByRole('button', { name: '成长记录' })).toBeInViewport({ ratio: 1 })
    }
    await section
        .getByRole('button', { name: /梦幻币/ })
        .first()
        .click()
    await expectCentered(page.getByRole('dialog', { name: '资源明细' }))
    await page.keyboard.press('Escape')
    await table.getByRole('button', { name: '更新养成' }).click()
    const dialog = page.getByRole('dialog', { name: '更新养成' })
    const field = dialog.getByLabel('角色 a的强身术新值')
    await dialog.getByRole('button', { name: '角色 a的强身术加一' }).click()
    await expect(field).toHaveValue('120')
    await expect(dialog.getByRole('group', { name: '剩余消耗' })).toContainText('→ 0')
    await field.press('ArrowDown')
    await expect(field).toHaveValue('119')
    await expect(dialog.getByRole('button', { name: '保存到档案' })).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await section.getByRole('radio', { name: '已达标 0' }).check()
    await section.getByRole('button', { name: '清除筛选' }).click()
    await expect(section.getByRole('searchbox')).toBeFocused()
    await expect(table).toBeVisible()
})

test('manual goals show their balance without a character roster', async ({ page }) => {
    const { section } = await openGoals(
        page,
        [],
        [
            {
                draft: {
                    id: 'fund',
                    name: '装备基金',
                    kind: 'manual',
                    memberIds: [],
                    category: 'money',
                    unit: '万',
                    targetHundredths: 800,
                },
                progressHundredths: 125,
                adjustments: [],
            },
        ],
        'default',
    )
    await section.getByRole('button', { name: '存钱：1.25 / 8 万' }).click()
    const dialog = page.getByRole('dialog', { name: '记目标增减' })
    await expect(dialog.getByText('当前进度：1.25 / 8 万')).toBeVisible()
    expect((await dialog.getByLabel('备注').boundingBox())!.width).toBeGreaterThan(600)
    await dialog.getByLabel('增减量（减少用负数）').fill('-1')
    await expect(dialog.getByText('记录后累计 0.25 万')).toBeVisible()
})

test('new combo uses placeholder rows when copying and locates invalid values on other tabs', async ({ page }) => {
    const roles = [profile('a', 150), profile('b', 149)]
    roles[0].draft.school = '大唐官府'
    roles[1].draft.school = '方寸山'
    const { section, goals } = await openGoals(page, roles)
    await section.getByRole('button', { name: '新增目标' }).click()
    const editor = page.getByRole('dialog', { name: '新增目标' })
    await editor.getByLabel('进度来源').selectOption('combo')
    await editor.getByLabel('养成项目 1').selectOption('school-skills:无双一击')
    await editor.getByLabel('目标值 1').fill('120')
    await editor.getByRole('button', { name: '保存目标' }).click()
    await expect(editor.getByRole('radio', { name: '角色 b' })).toBeChecked()
    await expect(editor.getByLabel('目标值 1')).toBeFocused()
    await editor.getByRole('radio', { name: '角色 a' }).check()
    await editor.getByRole('button', { name: '补充到其他角色' }).click()
    await editor.getByRole('button', { name: '保存目标' }).click()
    await expect(editor).toBeHidden()
    expect(goals[0].draft).toMatchObject({
        items: [
            { characterId: 'a', metric: { name: '无双一击' }, target: 120 },
            { characterId: 'b', metric: { name: '磬龙灭法' }, target: 120 },
        ],
    })
    await section.getByRole('button', { name: '更新养成' }).click()
    const dialog = page.getByRole('dialog', { name: '更新养成' })
    await expect(dialog.getByRole('button', { name: '角色 a的无双一击加一' })).toBeDisabled()
    const field = dialog.getByLabel('角色 a的无双一击新值')
    await field.fill('181')
    await dialog.getByRole('radio', { name: '角色 b' }).check()
    await dialog.getByRole('button', { name: '成长记录' }).click()
    await expect(page.getByRole('dialog', { name: '成长记录' }).getByLabel('角色', { exact: true })).toHaveValue('b')
    await page.keyboard.press('Escape')
    await dialog.getByRole('button', { name: '检查角色 a的输入' }).click()
    await expect(field).toBeFocused()
    await field.fill('0')
    await expect(dialog.getByText('已修改 1 项')).toBeVisible()
    await expect(dialog.getByText('可试算的项目有变化，仅展示修改后的剩余消耗。')).toBeVisible()
})

test('the goal name stays opaque above character columns during horizontal scrolling', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'sodium'))
    const characters = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id) => profile(id, 129))
    characters[0].draft.server = '紫禁城'
    characters[1].draft.name = characters[2].draft.name = '同名'
    characters[1].draft.server = '长安城'
    characters[2].draft.server = '西栅老街'
    const name = '全队角色等级提升至 175'
    const records: GoalRecord[] = [
        {
            draft: {
                id: 'wide-goal',
                kind: 'character',
                name,
                memberIds: characters.map((p) => p.draft.id),
                target: 175,
                metric: null,
            },
            progressHundredths: 0,
            adjustments: [],
        },
    ]
    const { section } = await openGoals(page, characters, records, 'default')
    const matrix = section.getByRole('table')
    const project = matrix.getByRole('rowheader')
    await expect(matrix.getByRole('button', { name: '角色 a', exact: true })).toHaveAttribute('title', '角色 a')
    await expect(matrix.getByRole('button', { name: '同名', exact: true })).toHaveText(['同名', '同名'])
    await expect(matrix).not.toContainText(/紫禁城|长安城|西栅老街/)
    await expect(project.getByText(name, { exact: true })).toBeVisible()
    const readPosition = () =>
        project.evaluate((cell) => {
            const table = cell.closest('table')!
            const scrollport = table.parentElement!
            return {
                fixed: cell.getBoundingClientRect().left,
                leftEdge: scrollport.getBoundingClientRect().left + scrollport.clientLeft,
                moving: cell.nextElementSibling!.getBoundingClientRect().left,
                scroll: scrollport.scrollLeft,
            }
        })
    const before = await readPosition()
    expect(Math.abs(before.fixed - before.leftEdge)).toBeLessThanOrEqual(1)
    await project.hover()
    await page.keyboard.down('Shift')
    try {
        await page.mouse.wheel(0, 480)
    } finally {
        await page.keyboard.up('Shift')
    }
    await expect.poll(async () => (await readPosition()).scroll).toBeGreaterThan(100)
    const after = await readPosition()
    expect(after.moving).toBeLessThan(before.moving - 100)
    expect(Math.abs(after.fixed - after.leftEdge)).toBeLessThanOrEqual(1)
    for (const header of [matrix.getByRole('columnheader', { name: '养成项目' }), project]) {
        const colors = await header.evaluate((element) => {
            const canvas = document.createElement('canvas')
            const context = canvas.getContext('2d')!
            const cells = Array.from(element.parentElement!.children, (cell) => getComputedStyle(cell).backgroundColor)
            context.fillStyle = cells[0]
            context.fillRect(0, 0, 1, 1)
            return { distinct: new Set(cells).size, alpha: context.getImageData(0, 0, 1, 1).data[3] }
        })
        expect(colors).toEqual({ distinct: 1, alpha: 255 })
    }
})

test('goals accept a signed manual adjustment and require confirmation to remove it', async ({ page }) => {
    const { section, goals } = await openGoals(page)
    await section.getByRole('button', { name: '新增目标' }).press('Enter')
    const create = page.getByRole('dialog', { name: '新增目标' })
    await expectCentered(create)
    await expect(create.getByLabel('目标名称')).toBeFocused()
    await create.getByLabel('目标名称').fill('全员 175')
    await create.getByLabel('进度来源').selectOption('level')
    await create.getByRole('checkbox', { name: '角色 a' }).check()
    await create.getByRole('checkbox', { name: '角色 b' }).check()
    await create.getByLabel('目标值').fill('175')
    await create.getByRole('button', { name: '保存目标' }).click()
    await expect(section.getByText('等级 ≥ 175 · 1/2 达标')).toBeVisible()
    await expect(section.getByRole('progressbar', { name: '角色 b的进度' })).toHaveAttribute('aria-valuetext', '待补录')
    await expect(section.getByRole('progressbar', { name: '全员 175总体进度' })).toHaveAttribute('aria-valuenow', '50')
    await section.getByRole('button', { name: '新增目标' }).click()
    await create.getByLabel('目标名称').fill('组合练级')
    await create.getByLabel('进度来源').selectOption('combo')
    await create.getByLabel('目标值 1').fill('150')
    await create.getByRole('radio', { name: '角色 b' }).check()
    await create.getByLabel('目标值 1').fill('160')
    await create.getByRole('button', { name: '保存目标' }).click()
    const combo = section.getByRole('article').filter({ hasText: '组合练级' })
    await expect(combo.getByRole('progressbar', { name: '组合练级总体进度' })).toHaveAttribute('aria-valuenow', '50')
    await combo.getByText('角色 b · 0/1 项').press('Enter')
    await expect(combo.getByRole('progressbar', { name: '角色 b的等级进度' })).toHaveAttribute(
        'aria-valuetext',
        '待补录',
    )
    await section.getByRole('button', { name: '新增目标' }).click()
    await create.getByLabel('目标名称').fill('购置装备')
    await create.getByLabel('单位').fill('件')
    await create.getByLabel('目标值').fill('3')
    await create.getByRole('button', { name: '保存目标' }).click()
    await section.getByRole('button', { name: '记增减' }).click()
    const adjust = page.getByRole('dialog', { name: '记目标增减' })
    await adjust.getByLabel('增减量（减少用负数）').fill('-1.25')
    await adjust.getByRole('button', { name: '保存进度' }).click()
    await expect(section.getByRole('article').getByText('手工累计：-1.25 / 3 件')).toBeVisible()
    await section.getByRole('button', { name: '进度流水（1）' }).click()
    const progressHistory = page.getByRole('dialog', { name: '目标进度历史' })
    await progressHistory.getByRole('button', { name: '删除第 1 条记录' }).click()
    const deletion = page.getByRole('dialog', { name: '删除进度记录' })
    await expect(deletion.getByRole('button', { name: '取消' })).toBeFocused()
    expect(goals[0].progressHundredths).toBe(-125)
    await deletion.getByRole('button', { name: '确认删除' }).click()
    await expect(progressHistory.getByText('暂无进度流水。')).toBeVisible()
    await progressHistory.getByRole('button', { name: '关闭弹窗' }).click()
    await expect(section.getByRole('article').getByText('手工累计：0 / 3 件')).toBeVisible()
    expect(await section.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
})

test('catalog goals work before recording stats and follow only the selected profile and field', async ({ page }) => {
    const first = profile('a', 100)
    const other = profile('b', 120)
    Object.assign(first.draft, { name: '清溪', server: '紫禁城', school: '大唐官府' })
    Object.assign(other.draft, { name: '清溪', server: '长安城', school: '方寸山' })
    const { section, goals } = await openGoals(page, [first, other])
    const dialog = page.getByRole('dialog', { name: '新增目标' })
    const start = async (name: string, mode: string) => {
        await section.getByRole('button', { name: '新增目标' }).click()
        await dialog.getByLabel('目标名称').fill(name)
        await dialog.getByLabel('进度来源').selectOption(mode)
        await dialog.getByRole('checkbox', { name: '清溪', exact: true }).first().check()
    }
    await start('练级', 'level')
    await dialog.getByLabel('目标值').fill('109')
    await dialog.getByRole('button', { name: '保存目标' }).click()
    await start('练技能', 'metric')
    const field = dialog.getByLabel('养成项目', { exact: true })
    await expect(field.locator('option[value="training:攻击修炼"]')).toHaveCount(1)
    await expect(field.locator('option[value="life-skills:强身术"]')).toHaveCount(1)
    await expect(field.locator('option[value="pet-training:育兽术"]')).toHaveCount(1)
    await field.selectOption('school-skills:无双一击')
    await expect(dialog.getByText(/当前值 · 待补录/)).toBeVisible()
    await dialog.getByLabel('目标值').fill('181')
    await dialog.getByRole('button', { name: '保存目标' }).click()
    await expect(dialog.getByRole('alert')).toBeVisible()
    await dialog.getByLabel('目标值').fill('120')
    await dialog.getByRole('button', { name: '保存目标' }).click()
    await expect(section.getByText('还差 9', { exact: true })).toBeVisible()
    const skill = section.getByRole('article').filter({ hasText: '练技能' })
    await expect(skill.getByRole('button', { name: '清溪', exact: true })).toHaveText('清溪')
    await expect(skill.getByText('待补录')).toBeVisible()
    expect(goals[0].draft).toMatchObject({
        memberIds: ['a'],
        metric: { group: 'school-skills', name: '无双一击' },
        target: 120,
    })
    first.draft.level = 109
    other.draft.metrics.push({ group: 'school-skills', name: '无双一击', value: 120 })
    await section.getByRole('button', { name: '重新读取' }).click()
    await expect(section.getByRole('article').filter({ hasText: '练级' }).getByText('已达标')).toBeVisible()
    await expect(skill.getByText('待补录')).toBeVisible()
    first.draft.metrics.push({ group: 'school-skills', name: '无双一击', value: 0 })
    await section.getByRole('button', { name: '重新读取' }).click()
    await expect(skill.getByText('0 / 120')).toBeVisible()
    await section.getByRole('radio', { name: '进行中' }).check()
    await expect(section.getByRole('article')).toHaveCount(1)
    await section.getByRole('searchbox').fill('紫禁城')
    await expect(skill).toBeVisible()
    await section.getByRole('searchbox').fill('长安城')
    await expect(section.getByRole('article')).toHaveCount(0)
    await section.getByRole('searchbox').fill('无双')
    await expect(skill).toBeVisible()
})

test('money and equipment use independent balances, dated logs and recomputed completion after deleting one entry', async ({
    page,
}) => {
    const { section, goals } = await openGoals(page, [])
    const dialog = page.getByRole('dialog', { name: '新增目标' })
    for (const [mode, name, target] of [
        ['money', '存一笔', '8'],
        ['gear', '攒装备', '2'],
    ]) {
        await section.getByRole('button', { name: '新增目标' }).click()
        await dialog.getByLabel('目标名称').fill(name)
        await dialog.getByLabel('进度来源').selectOption(mode)
        await expect(dialog.getByLabel('单位')).toHaveValue(mode === 'gear' ? '件' : '万')
        await dialog.getByLabel('目标值').fill(target)
        await dialog.getByRole('button', { name: '保存目标' }).click()
        await expect(dialog).toBeHidden()
    }
    await section.getByLabel('目标类型').selectOption('money')
    await expect(section.getByRole('article')).toHaveCount(1)
    const money = section.getByRole('article').filter({ hasText: '存一笔' })
    const adjust = page.getByRole('dialog', { name: '记目标增减' })
    for (const delta of ['6.25', '2', '-0.1']) {
        await money.getByRole('button', { name: '记增减' }).click()
        await adjust.getByLabel('增减量（减少用负数）').fill(delta)
        await adjust.getByLabel('记录日期', { exact: true }).fill('2026-12-10')
        await adjust.getByLabel('备注').fill(`调整 ${delta}`)
        await adjust.getByRole('button', { name: '保存进度' }).click()
        await expect(adjust).toBeHidden()
    }
    await expect(money.getByText('已达标')).toBeVisible()
    await expect(money.getByText('存钱：8.15 / 8 万')).toBeVisible()
    await money.getByRole('button', { name: '进度流水（3）' }).click()
    const history = page.getByRole('dialog', { name: '目标进度历史' })
    await expect(history.getByText('2026-12-10')).toHaveCount(3)
    await expect(history.getByText('累计 8.25 万')).toBeVisible()
    await history.getByRole('button', { name: '删除第 2 条记录' }).click()
    await page.getByRole('button', { name: '确认删除' }).click()
    await expect(history.getByText('调整 2')).toHaveCount(0)
    await history.press('Escape')
    await expect(money.getByText('存钱：6.15 / 8 万')).toBeVisible()
    await expect(money.getByText('进行中')).toBeVisible()
    expect(goals.map((row) => row.progressHundredths)).toEqual([0, 615])
    await money.getByRole('button', { name: '记增减' }).click()
    await adjust.getByRole('button', { name: '修改目标' }).click()
    const editor = page.getByRole('dialog', { name: '修改目标' })
    await editor.getByLabel('目标值').fill('6')
    await editor.getByRole('button', { name: '保存目标' }).click()
    await expect(money.getByText('存钱：6.15 / 6 万')).toBeVisible()
    expect(goals[1]).toMatchObject({ progressHundredths: 615, adjustments: [{}, {}] })
    await section.getByLabel('目标类型').selectOption('gear')
    await expect(section.getByText('装备：0 / 2 件')).toBeVisible()
})

test('combined goals exclude missing members without summing different measures', { tag: '@logic' }, () => {
    const draft = {
        id: 'mix',
        kind: 'combo' as const,
        name: '进度',
        memberIds: ['a', 'b', 'c'],
        items: [
            { characterId: 'a', metric: null, target: 109 },
            { characterId: 'a', metric: { group: 'training' as const, name: '攻击修炼' }, target: 15 },
            { characterId: 'b', metric: null, target: 110 },
            { characterId: 'c', metric: null, target: 110 },
        ],
    }
    const progress = comboProgress(draft, [profile('a', 120), profile('b', 150)])
    expect(progress).toMatchObject({ applicable: 3, met: 2, percent: 67, completed: false })
    expect(progress.groups[0].rows[0]).toMatchObject({ value: 120, percent: 100 })
    expect(progress.groups[1]).toMatchObject({ applicable: 1, rows: [{ state: 'met' }] })
    expect(progress.groups[2]).toMatchObject({ applicable: 0, rows: [{ reason: 'missing' }] })
    expect(comboProgress(draft, [])).toMatchObject({ applicable: 0, completed: false, percent: 0 })
})

test(
    'team edits retry as one batch, refresh related goals and feed history and the calculator',
    { tag: '@fantasy.growth' },
    async ({ page }) => {
        const first = profile('a', 100)
        const second = profile('b', 108)
        const metric = { group: 'training' as const, name: '攻击修炼' }
        Object.assign(first.draft, { name: '清溪', server: '紫禁城', metrics: [{ ...metric, value: 10 }] })
        Object.assign(second.draft, { name: '清溪', server: '长安城' })
        const { section, attempts } = await openGoals(page, [first, second])
        const create = page.getByRole('dialog', { name: '新增目标' })
        for (const [index, name] of ['紫禁城', '长安城'].entries()) {
            await section.getByRole('button', { name: '新增目标' }).click()
            await create.getByLabel('目标名称').fill(`${name}修炼`)
            await create.getByLabel('进度来源').selectOption('metric')
            await create.getByRole('checkbox', { name: '清溪', exact: true }).nth(index).check()
            await create.getByLabel('养成项目', { exact: true }).selectOption('training:攻击修炼')
            await create.getByLabel('目标值').fill('12')
            await create.getByRole('button', { name: '保存目标' }).click()
        }
        await section.getByRole('button', { name: '新增目标' }).click()
        await create.getByLabel('目标名称').fill('队伍成长')
        await create.getByLabel('进度来源').selectOption('combo')
        const members = create.getByRole('radio', { name: '清溪', exact: true })
        for (const index of [0, 1]) {
            await members.nth(index).check()
            await create.getByLabel('养成项目 1').selectOption('training:攻击修炼')
            await create.getByLabel('目标值 1').fill('12')
        }
        await members.first().check()
        await create.getByRole('button', { name: '添加组合项目' }).click()
        await expect(create.getByLabel('养成项目 2').locator('option[value="training:攻击修炼"]')).toBeDisabled()
        await create.getByLabel('养成项目 2').selectOption(':level')
        await create.getByLabel('目标值 2').fill('109')
        await create.getByRole('button', { name: '保存目标' }).click()
        const team = section.getByRole('article').filter({ hasText: '队伍成长' })
        const trigger = team.getByRole('button', { name: '更新养成' })
        await trigger.press('Enter')
        const edit = page.getByRole('dialog', { name: '更新养成' })
        const attack = edit.getByRole('textbox', { name: '清溪的攻击修炼新值' })
        const save = edit.getByRole('button', { name: '保存到档案' })
        await expect(attack).toBeFocused()
        await expect(save).toBeDisabled()
        await attack.fill('26')
        await expect(edit.getByRole('alert')).toContainText('25')
        await expect(save).toBeDisabled()
        await attack.fill('13')
        await expect(edit.getByText('超出 1')).toBeVisible()
        await expect(edit.getByText('10 → 13 / 12')).toBeVisible()
        await expect(edit.getByText('本次保存也会刷新 1 个关联目标。')).toBeVisible()
        await edit.getByLabel('清溪的等级新值').fill('109')
        await save.press('Enter')
        await expect(edit.getByRole('alert')).toContainText('可重试')
        await expect(attack).toHaveValue('13')
        await save.click()
        await expect(edit).toBeHidden()
        await expect(trigger).toBeFocused()
        expect(attempts[1]).toEqual([
            {
                characterId: 'a',
                expectedRevision: 1,
                changes: [
                    { metric, value: 13 },
                    { metric: null, value: 109 },
                ],
            },
        ])
        expect(attempts[1]).toEqual(attempts[0])
        await expect(team.getByText('组合目标 · 2/3 项达标')).toBeVisible()
        await expect(section.getByRole('article').filter({ hasText: '紫禁城修炼' }).getByText('13 / 12')).toBeVisible()
        const other = section.getByRole('article').filter({ hasText: '长安城修炼' })
        await expect(other.getByText('待补录')).toBeVisible()
        await other.getByRole('button', { name: '更新养成' }).click()
        await edit.getByLabel('清溪的攻击修炼新值').fill('0')
        await save.click()
        await expect(other.getByText('0 / 12')).toBeVisible()
        await team.getByRole('button', { name: '成长记录' }).click()
        const history = page.getByRole('dialog', { name: '成长记录' })
        await expect(history.getByLabel('角色', { exact: true }).locator('option')).toHaveText(['清溪', '清溪'])
        await expect(history.getByText('+3', { exact: true })).toBeVisible()
        await expect(history.getByRole('region', { name: '修改前' }).getByLabel('起始版本')).toHaveValue('1')
        await expect(history.getByRole('region', { name: '修改后' }).getByLabel('对比版本')).toHaveValue('2')
        await expect(history.getByText('2 项变化')).toBeVisible()
        await history.getByLabel('角色', { exact: true }).selectOption('b')
        await expect(history.getByText('新增', { exact: true })).toBeVisible()
        await expect(history.getByRole('region', { name: '修改后' }).locator('.reading')).toHaveText('0')
        await expect(history.getByText('+3', { exact: true })).toHaveCount(0)
        await page.keyboard.press('Escape')
        await page
            .getByRole('navigation', { name: '梦幻助手二级导航' })
            .getByRole('button', { name: '工具箱', exact: true })
            .click()
        await page
            .getByRole('region', { name: '工具箱', exact: true })
            .getByRole('button', { name: '养成计算器', exact: true })
            .click()
        await page.getByRole('radio', { name: '综合计算' }).press('Space')
        await expect(page.getByLabel('攻击修炼当前', { exact: true })).toHaveValue('13')
    },
)

test('combo fields with matching names keep distinct group labels in readouts and inputs', async ({ page }) => {
    const role = profile('a', 109)
    role.draft.metrics.push({ group: 'attributes', name: '防御修炼', value: 10 })
    const { section } = await openGoals(page, [role])
    await section.getByRole('button', { name: '新增目标' }).click()
    const create = page.getByRole('dialog', { name: '新增目标' })
    await create.getByLabel('目标名称').fill('同名项目')
    await create.getByLabel('进度来源').selectOption('combo')
    await create.getByLabel('养成项目 1').selectOption('attributes:防御修炼')
    await create.getByLabel('养成项目 2').selectOption('training:防御修炼')
    for (const n of [1, 2]) await create.getByLabel('目标值 ' + n).fill('15')
    await create.getByRole('button', { name: '保存目标' }).click()
    await section.getByText('角色 a · 0/2 项').click()
    for (const group of ['角色属性', '人物修炼']) await expect(section.getByText(group + ' · 防御修炼')).toBeVisible()
    await section.getByRole('button', { name: '更新养成' }).click()
    for (const group of ['角色属性', '人物修炼'])
        await expect(page.getByLabel('角色 a的' + group + ' · 防御修炼新值')).toBeVisible()
})
