import { expect, test, type Page } from '@playwright/test'

import type { CharacterProfile } from '../src/contracts/characters'
import type { GoalAdjustment, GoalDraft, GoalGrowthUpdate, GoalRecord } from '../src/contracts/goals'
import { characterProgress, comboProgress, parseHundredths } from '../src/features/fantasy-assistant/goals/progress'

const profile = (id: string, level: number | null, archived = false): CharacterProfile => ({
  draft: { id, name: `角色 ${id}`, server: '', school: '', level, archived, metrics: [], equipment: [], pets: [] },
  revision: 1, savedAt: '2026-11-02T10:00:00Z',
})

test('manual goal input is exact and a missing character metric never counts as zero or completed', () => {
  expect(parseHundredths('0.01')).toBe(1)
  expect(parseHundredths('-2.78')).toBe(-278)
  expect(parseHundredths('0')).toBeNull()
  expect(parseHundredths('1.002')).toBeNull()
  expect(parseHundredths('1e3')).toBeNull()
  const draft = { id: 'g', kind: 'character', name: '175级', memberIds: ['a', 'b'], target: 175, metric: null } as const
  const goal = { ...draft, memberIds: [...draft.memberIds] }
  const unsure = characterProgress(goal, [profile('a', 175), profile('b', null), profile('new', 175)])
  expect(unsure).toMatchObject({ met: 1, applicable: 2, completed: false })
  expect(unsure.rows.map(({ id, state }) => [id, state])).toEqual([['a', 'met'], ['b', 'unknown']])
  expect(characterProgress(goal, [profile('a', 175, true), profile('b', 175, true)]).completed).toBe(false)
  expect(characterProgress(goal, [profile('a', 175), profile('b', 175)]).completed).toBe(true)
  expect(characterProgress(goal, [profile('a', 175), profile('b', 140)])).toMatchObject({ met: 1, percent: 90 })
  const combo = { ...goal, kind: 'combo' as const, items: [
    { characterId: 'a', metric: null, target: 175 }, { characterId: 'b', metric: null, target: 175 },
  ] }
  expect(comboProgress(combo, [profile('a', 175), profile('b', 140)])).toMatchObject({ met: 1, percent: 50 })
})

test('only applicable schools count towards a school-skill goal', () => {
  const characters = [profile('a', 175), profile('b', 175), profile('c', 175)]
  characters[0].draft.school = '大唐官府'
  characters[1].draft.school = '大唐官府'
  characters[2].draft.school = '方寸山'
  const metric = { group: 'school-skills', name: '无双一击' } as const
  characters[0].draft.metrics.push({ ...metric, value: 175 })
  const draft = { id: 'g', kind: 'character', name: '师门', memberIds: ['a', 'b', 'c'], target: 175, metric } as const
  const goal = characterProgress({ ...draft, memberIds: [...draft.memberIds] }, characters)
  expect(goal).toMatchObject({ met: 1, applicable: 2, completed: false, percent: 50 })
  expect(goal.rows.map(row => row.state)).toEqual(['met', 'unknown', 'inactive'])
})

async function openGoals(page: Page, characters = [profile('a', 175), profile('b', null)]) {
  const goals: GoalRecord[] = []
  const history = new Map(characters.map(p => [p.draft.id, [structuredClone(p)]]))
  const attempts: GoalGrowthUpdate[][] = []
  await page.exposeFunction('goalTestInvoke', (command: string, payload: { id?: string; updates?: GoalGrowthUpdate[]; goalId?: string; draft?: GoalDraft; adjustment?: GoalAdjustment; adjustmentId?: string } = {}) => {
    if (command === 'list_goals') return goals
    if (command === 'list_characters') return characters
    if (command === 'create_goal' && payload.draft) {
      const goal = { draft: payload.draft, progressHundredths: 0, adjustments: [] }
      goals.unshift(goal)
      return goal
    }
    const record = goals.find(g => g.draft.id === payload.goalId)
    if (command === 'list_character_history' && payload.id) return history.get(payload.id)
    if (command === 'update_goal_progress' && record && payload.updates) {
      attempts.push(payload.updates)
      if (attempts.length === 1) throw new Error('storage-unavailable')
      return payload.updates.map(({ characterId, changes }) => {
        const role = characters.find(p => p.draft.id === characterId)!
        for (const { value, metric } of changes) {
          if (!metric) role.draft.level = value
          else {
            const row = role.draft.metrics.find(r => r.group === metric.group && r.name === metric.name)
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
  })
  await page.addInitScript(() => {
    const host = window as unknown as { goalTestInvoke: (command: string, payload: unknown) => Promise<unknown> }
    Object.assign(window, {
      isTauri: true,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: () => 1, invoke: (command: string, payload: unknown) => host.goalTestInvoke(command, payload),
      },
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
    })
  })
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '梦幻助手' }).click()
  await page.getByRole('navigation', { name: '梦幻助手二级导航' }).getByRole('button', { name: '养成目标', exact: true }).press('Enter')
  const section = page.getByRole('region', { name: '养成目标', exact: true })
  return { section, goals, attempts }
}

test('goals accept a signed manual adjustment and require confirmation to remove it', async ({ page }) => {
  const { section, goals } = await openGoals(page)
  await section.getByRole('button', { name: '新建目标' }).press('Enter')
  const create = page.getByRole('dialog', { name: '新建目标' })
  await expect(create.getByLabel('目标名称')).toBeFocused()
  await create.getByLabel('目标名称').fill('全员 175')
  await create.getByLabel('进度来源').selectOption('level')
  await create.getByRole('checkbox', { name: '角色 a' }).check()
  await create.getByRole('checkbox', { name: '角色 b' }).check()
  await create.getByLabel('目标值').fill('175')
  await create.getByRole('button', { name: '保存目标' }).click()
  await expect(section.getByText('等级 ≥ 175 · 1/2 名适用角色达标')).toBeVisible()
  await expect(section.getByText('待补录')).toBeVisible()
  await expect(section.getByRole('progressbar', { name: '全员 175总体进度' })).toHaveAttribute('aria-valuenow', '50')
  await section.getByRole('button', { name: '新建目标' }).click()
  await create.getByLabel('目标名称').fill('组合练级')
  await create.getByLabel('进度来源').selectOption('combo')
  await create.getByLabel('角色 2').selectOption('b')
  await create.getByLabel('目标值 1').fill('150')
  await create.getByLabel('目标值 2').fill('160')
  await create.getByRole('button', { name: '保存目标' }).click()
  const combo = section.getByRole('article').filter({ hasText: '组合练级' })
  await expect(combo.getByRole('progressbar', { name: '组合练级总体进度' })).toHaveAttribute('aria-valuenow', '50')
  await combo.getByText('角色 b · 0/1 项').press('Enter')
  await expect(combo.getByRole('progressbar', { name: '角色 b的等级进度' })).toHaveAttribute('aria-valuetext', '待补录')
  await section.getByRole('button', { name: '新建目标' }).click()
  await create.getByLabel('目标名称').fill('购置装备')
  await create.getByLabel('单位').fill('件')
  await create.getByLabel('目标值').fill('3')
  await create.getByRole('button', { name: '保存目标' }).click()
  await section.getByRole('button', { name: '记增减' }).click()
  const adjust = page.getByRole('dialog', { name: '记目标增减' })
  await adjust.getByLabel('增减量（减少用负数）').fill('-1.25')
  await adjust.getByRole('button', { name: '保存进度' }).click()
  await expect(section.getByText('手工累计：-1.25 / 3 件')).toBeVisible()
  await section.getByText('进度流水（1）').click()
  const progressHistory = page.getByRole('dialog', { name: '目标进度历史' })
  await progressHistory.getByRole('button', { name: '删除第 1 条记录' }).click()
  const deletion = page.getByRole('dialog', { name: '删除进度记录' })
  await expect(deletion.getByRole('button', { name: '取消' })).toBeFocused()
  expect(goals[0].progressHundredths).toBe(-125)
  await deletion.getByRole('button', { name: '确认删除' }).click()
  await expect(progressHistory.getByText('暂无进度流水。')).toBeVisible()
  await progressHistory.getByRole('button', { name: '关闭弹窗' }).click()
  await expect(section.getByText('手工累计：0 / 3 件')).toBeVisible()
  expect(await section.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
})

test('catalog goals work before recording stats and follow only the selected profile and field', async ({ page }) => {
  const first = profile('a', 100)
  const other = profile('b', 120)
  Object.assign(first.draft, { name: '清溪', server: '紫禁城', school: '大唐官府' })
  Object.assign(other.draft, { name: '清溪', server: '长安城', school: '方寸山' })
  const { section, goals } = await openGoals(page, [first, other])
  const dialog = page.getByRole('dialog', { name: '新建目标' })
  const start = async (name: string, mode: string) => {
    await section.getByRole('button', { name: '新建目标' }).click()
    await dialog.getByLabel('目标名称').fill(name)
    await dialog.getByLabel('进度来源').selectOption(mode)
    await dialog.getByRole('checkbox', { name: '清溪 · 紫禁城' }).check()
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
  await expect(skill.getByText('待补录')).toBeVisible()
  expect(goals[0].draft).toMatchObject({ memberIds: ['a'], metric: { group: 'school-skills', name: '无双一击' }, target: 120 })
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
  await section.getByRole('searchbox').fill('长安城')
  await expect(section.getByRole('article')).toHaveCount(0)
  await section.getByRole('searchbox').fill('无双')
  await expect(skill).toBeVisible()
})

test('money and equipment use independent balances, dated logs and recomputed completion after deleting one entry', async ({ page }) => {
  const { section, goals } = await openGoals(page, [])
  const dialog = page.getByRole('dialog', { name: '新建目标' })
  for (const [mode, name, target] of [['money', '存一笔', '8'], ['gear', '攒装备', '2']]) {
    await section.getByRole('button', { name: '新建目标' }).click()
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
  await money.getByText('进度流水（3）').click()
  const history = page.getByRole('dialog', { name: '目标进度历史' })
  await expect(history.getByText('2026-12-10')).toHaveCount(3)
  await expect(history.getByText('累计 8.25 万')).toBeVisible()
  await history.getByRole('button', { name: '删除第 2 条记录' }).click()
  await page.getByRole('button', { name: '确认删除' }).click()
  await expect(history.getByText('调整 2')).toHaveCount(0)
  await history.press('Escape')
  await expect(money.getByText('存钱：6.15 / 8 万')).toBeVisible()
  await expect(money.getByText('进行中')).toBeVisible()
  expect(goals.map(row => row.progressHundredths)).toEqual([0, 615])
  await section.getByLabel('目标类型').selectOption('gear')
  await expect(section.getByText('装备：0 / 2 件')).toBeVisible()
})

test('combined goals exclude missing and archived members without summing different measures', () => {
  const draft = { id: 'mix', kind: 'combo' as const, name: '进度', memberIds: ['a', 'b', 'c'], items: [
    { characterId: 'a', metric: null, target: 109 },
    { characterId: 'a', metric: { group: 'training' as const, name: '攻击修炼' }, target: 15 },
    { characterId: 'b', metric: null, target: 110 }, { characterId: 'c', metric: null, target: 110 },
  ] }
  const progress = comboProgress(draft, [profile('a', 120), profile('b', 150, true)])
  expect(progress).toMatchObject({ applicable: 2, met: 1, percent: 50, completed: false })
  expect(progress.groups[0].rows[0]).toMatchObject({ value: 120, percent: 100 })
  expect(progress.groups[1]).toMatchObject({ applicable: 0, rows: [{ reason: 'archived' }] })
  expect(progress.groups[2]).toMatchObject({ applicable: 0, rows: [{ reason: 'missing' }] })
  expect(comboProgress(draft, [])).toMatchObject({ applicable: 0, completed: false, percent: 0 })
})

test('team edits retry as one batch, refresh related goals and feed history and the calculator', async ({ page }) => {
  const first = profile('a', 100)
  const second = profile('b', 108)
  const metric = { group: 'training' as const, name: '攻击修炼' }
  Object.assign(first.draft, { name: '清溪', server: '紫禁城', metrics: [{ ...metric, value: 10 }] })
  Object.assign(second.draft, { name: '清溪', server: '长安城' })
  const { section, attempts } = await openGoals(page, [first, second])
  const create = page.getByRole('dialog', { name: '新建目标' })
  for (const name of ['紫禁城', '长安城']) {
    await section.getByRole('button', { name: '新建目标' }).click()
    await create.getByLabel('目标名称').fill(`${name}修炼`)
    await create.getByLabel('进度来源').selectOption('metric')
    await create.getByRole('checkbox', { name: `清溪 · ${name}` }).check()
    await create.getByLabel('养成项目', { exact: true }).selectOption('training:攻击修炼')
    await create.getByLabel('目标值').fill('12')
    await create.getByRole('button', { name: '保存目标' }).click()
  }
  await section.getByRole('button', { name: '新建目标' }).click()
  await create.getByLabel('目标名称').fill('队伍成长')
  await create.getByLabel('进度来源').selectOption('combo')
  for (const n of [1, 2]) {
    await create.getByLabel(`养成项目 ${n}`).selectOption('training:攻击修炼')
    await create.getByLabel(`目标值 ${n}`).fill('12')
  }
  await create.getByRole('button', { name: '添加组合项目' }).click()
  await expect(create.getByLabel('养成项目 3').locator('option[value="training:攻击修炼"]')).toBeDisabled()
  await create.getByLabel('养成项目 3').selectOption(':level')
  await create.getByLabel('目标值 3').fill('109')
  await create.getByRole('button', { name: '保存目标' }).click()
  const team = section.getByRole('article').filter({ hasText: '队伍成长' })
  const trigger = team.getByRole('button', { name: '更新养成' })
  await trigger.press('Enter')
  const edit = page.getByRole('dialog', { name: '更新养成' })
  const attack = edit.getByLabel('清溪 · 紫禁城的攻击修炼新值')
  const save = edit.getByRole('button', { name: '保存到档案' })
  await expect(attack).toBeFocused()
  await expect(save).toBeDisabled()
  await attack.fill('26')
  await expect(edit.getByRole('alert')).toContainText('25')
  await expect(save).toBeDisabled()
  await attack.fill('13')
  await expect(edit.getByText('超出 1')).toBeVisible()
  await expect(edit.getByText('10 → 13 / 12')).toBeVisible()
  await edit.getByLabel('清溪 · 紫禁城的等级新值').fill('109')
  await save.press('Enter')
  await expect(edit.getByRole('alert')).toContainText('可重试')
  await expect(attack).toHaveValue('13')
  await save.click()
  await expect(edit).toBeHidden()
  await expect(trigger).toBeFocused()
  expect(attempts[1]).toEqual([{ characterId: 'a', expectedRevision: 1, changes: [{ metric, value: 13 }, { metric: null, value: 109 }] }])
  expect(attempts[1]).toEqual(attempts[0])
  await expect(team.getByText('组合目标 · 2/3 项达标')).toBeVisible()
  await expect(section.getByRole('article').filter({ hasText: '紫禁城修炼' }).getByText('13 / 12')).toBeVisible()
  const other = section.getByRole('article').filter({ hasText: '长安城修炼' })
  await expect(other.getByText('待补录')).toBeVisible()
  await other.getByRole('button', { name: '更新养成' }).click()
  await edit.getByLabel('清溪 · 长安城的攻击修炼新值').fill('0')
  await save.click()
  await expect(other.getByText('0 / 12')).toBeVisible()
  await team.getByRole('button', { name: '成长记录' }).click()
  const history = page.getByRole('dialog', { name: '成长记录' })
  await expect(history.getByText('+3', { exact: true })).toBeVisible()
  await history.getByLabel('角色', { exact: true }).selectOption('b')
  await expect(history.getByText('+3', { exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByRole('navigation', { name: '梦幻助手二级导航' }).getByRole('button', { name: '工具箱', exact: true }).click()
  await page.getByRole('region', { name: '工具箱', exact: true }).getByRole('button', { name: '养成计算器', exact: true }).click()
  await page.getByRole('radio', { name: '综合计算' }).press('Space')
  await expect(page.getByLabel('攻击修炼当前', { exact: true })).toHaveValue('13')
})

test('combo fields with matching names keep distinct group labels in readouts and inputs', async ({ page }) => {
  const role = profile('a', 109)
  role.draft.metrics.push({ group: 'attributes', name: '防御修炼', value: 10 })
  const { section } = await openGoals(page, [role])
  await section.getByRole('button', { name: '新建目标' }).click()
  const create = page.getByRole('dialog', { name: '新建目标' })
  await create.getByLabel('目标名称').fill('同名项目')
  await create.getByLabel('进度来源').selectOption('combo')
  await create.getByLabel('养成项目 1').selectOption('attributes:防御修炼')
  await create.getByLabel('养成项目 2').selectOption('training:防御修炼')
  for (const n of [1, 2]) await create.getByLabel('目标值 ' + n).fill('15')
  await create.getByRole('button', { name: '保存目标' }).click()
  await section.getByText('角色 a · 0/2 项').click()
  for (const group of ['角色属性', '人物修炼']) await expect(section.getByText(group + ' · 防御修炼')).toBeVisible()
  await section.getByRole('button', { name: '更新养成' }).click()
  for (const group of ['角色属性', '人物修炼']) await expect(page.getByLabel('角色 a的' + group + ' · 防御修炼新值')).toBeVisible()
})
