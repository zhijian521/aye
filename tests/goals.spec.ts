import { expect, test } from '@playwright/test'

import type { CharacterProfile } from '../src/contracts/characters'
import type { GoalAdjustment, GoalDraft, GoalRecord } from '../src/contracts/goals'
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

test('goals accept a signed manual adjustment and require confirmation to remove it', async ({ page }) => {
  const goals: GoalRecord[] = []
  await page.exposeFunction('goalTestInvoke', (command: string, payload: { draft?: GoalDraft; adjustment?: GoalAdjustment; adjustmentId?: string } = {}) => {
    if (command === 'list_goals') return goals
    if (command === 'list_characters') return [profile('a', 175), profile('b', null)]
    if (command === 'create_goal' && payload.draft) {
      const goal = { draft: payload.draft, progressHundredths: 0, adjustments: [] }
      goals.unshift(goal)
      return goal
    }
    if (command === 'adjust_goal' && payload.adjustment) {
      goals[0].adjustments.unshift(payload.adjustment)
      goals[0].progressHundredths += payload.adjustment.deltaHundredths
      return goals[0]
    }
    if (command === 'remove_goal_adjustment') {
      goals[0].adjustments = goals[0].adjustments.filter(({ id }) => id !== payload.adjustmentId)
      goals[0].progressHundredths = goals[0].adjustments.reduce((total, row) => total + row.deltaHundredths, 0)
      return goals[0]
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
