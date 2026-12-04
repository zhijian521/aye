import { expect, test } from '@playwright/test'

import { matchText, parseMatchInput } from '../src/features/fantasy-assistant/recognition/match'

const match = (scene: Parameters<typeof matchText>[0], ...lines: string[]) => matchText(scene, parseMatchInput(lines.join('\n')))

test('matches character fields independently and preserves evidence and conflicts', () => {
  const match = matchText('character', parseMatchInput('[{"id":"n","text":"名 称 ： 小 甲"},{"id":"l","text":"等 级 ： １７５"}]'))
  expect(match.status).toBe('matched')
  expect(match.candidates[0].source.map(({ id }) => id)).toEqual(['n', 'l'])
  expect(match.candidates[0].fields.map(({ value }) => value)).toEqual(['小甲', '175'])
  expect(matchText('character', parseMatchInput('名称:甲\n昵称:乙\n等级:175.1')).candidates[0].uncertain)
    .toEqual(['名称有多个不同候选', '没有可靠的等级'])
  expect(matchText('character', parseMatchInput('等级:201')).status).toBe('no-match')
  expect(() => parseMatchInput('[{"id":"n","text":"a"},{"id":"n","text":"b"}]')).toThrow('文字块 ID 不能重复')
  expect(() => parseMatchInput('a\n'.repeat(200))).toThrow('200 行')
})

test('keeps folded ghost tasks distinct and does not repair uncertain numbers', () => {
  const result = match('ghost', '钟馗抓鬼（第1个）：去建邺204，', '107附近抓辰时二刻。', '降服千年厉鬼：去碗子山的（60，141）处。')
  expect(result.status).toBe('matched')
  expect(result.candidates.map(({ kind, position }) => [kind, position?.precision])).toEqual([['小鬼', 'range'], ['大鬼', 'point']])
  expect(result.candidates[0].fields[0].value).toBe('建邺城')
  for (const input of ['去碗子山600，45附近', '去江南野外134,5q附近', '去江南野外0,0附近', '去江南野外134,54抓鬼']) {
    const result = match('ghost', `钟馗抓鬼：${input}`)
    expect(result.status).toBe('ambiguous')
    expect(result.candidates[0].position).toBeUndefined()
  }
  expect(match('ghost', '降服千年厉鬼：去海底迷宫一层0,0附近').candidates[0].position?.precision).toBe('whole')
})

test('reports announcement destinations, not introductory maps, and ignores non-system and result messages', () => {
  const result = match('announcement', '[世界]二十八星宿降临花果山。',
    '［系统］花果山挖宝时在妖王脑袋上敲出了一个大包，妖王气得正在', '女娲神迹寻衅闹事，各路英雄快前往平乱啊！',
    '【系统】突然受到少侠的惊扰，一群携带宝贝的梦魇夜叉又跑到了花果山，', '三界勇士们赶紧去寻找他们吧！',
    '[系统]二十八星宿降临花果山、', '龙宫，等待有缘人。',
    '[系统]二十八星宿被击败，新的挑战者现身了。',
    '[系统]（衣冠古丘）剑灵开古丘！大唐国境（321，123）处忽然出现一座诡异的墓碑，',
    '[系统]少侠挖塌了妖怪的房子，妖怪正在碗子山四处肆虐！',
    '[系统]少侠砸坏了怪物幼儿园，一群宝宝正在', '建邺城哭闹！')
  expect(result.status).toBe('matched')
  expect(result.candidates.map(({ kind, fields }) => [kind, fields.map(({ value }) => value)])).toEqual([
    ['妖王', ['女娲神迹']], ['梦魇夜叉', ['花果山']], ['星宿', ['花果山', '龙宫']],
    ['衣冠古丘', ['大唐国境', '321, 123']], ['封妖', ['碗子山']], ['幼儿园', ['建邺城']],
  ])
})

test('text matching works without OCR at narrow width with reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '梦幻助手' }).click()
  await page.getByRole('navigation', { name: '梦幻助手二级导航' }).getByRole('button', { name: 'OCR 与匹配' }).press('Enter')
  const scope = page.getByRole('region', { name: 'OCR 与匹配', exact: true })
  await expect(scope).toContainText('截图识别目前在 Windows 桌面版试用')
  const input = scope.getByLabel('原始文本或文字块 JSON')
  await input.fill('名称：少侠\n等级 175')
  await scope.getByRole('button', { name: '匹配文字' }).press('Enter')
  await expect(scope.getByRole('status')).toContainText('找到候选')
  await scope.getByText('查看原文依据').press('Enter')
  await expect(scope.getByText('2 · 等级 175')).toBeVisible()
  expect(await scope.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await input.fill('[{')
  await scope.getByRole('button', { name: '匹配文字' }).click()
  await expect(scope.getByRole('alert')).toContainText('文字块 JSON 无效')
})
