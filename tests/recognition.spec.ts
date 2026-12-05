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


test('watching requires a user-selected target, deduplicates repeated results and stops on navigation', async ({ page }) => {
  const releases: number[] = []
  const captures: number[] = []
  let currentSession = 12
  let noTask = false
  await page.exposeFunction('windowCaptureTest', (command: string, args: { offer?: number; session?: number } = {}) => {
    if (command === 'list_capture_windows') return [{ id: 7, title: '合成游戏窗口' }]
    if (command === 'start_window_capture' && args.offer === 7) return ++currentSession
    if (command === 'read_window_capture') {
      captures.push(args.session!)
      const texts = args.session === 13 ? ['[系统]少侠在傲来国挖塌了妖怪的房子，妖怪正在建邺城四处肆虐。', '[系统]二十八星宿降临花果山。']
        : noTask ? ['空白任务栏'] : ['钟馗抓鬼：去建邺204，107附近抓鬼。', '降服千年厉鬼：去碗子山的（60，141）处。']
      return { width: 800, height: 600, lines: texts.map((text, index) => ({ id: String(index), text })) }
    }
    if (command === 'stop_window_capture') releases.push(args.session!)
  })
  await page.addInitScript(() => {
    const host = window as unknown as { windowCaptureTest: (cmd: string, payload: unknown) => Promise<unknown> }
    Object.assign(window, {
      isTauri: true, __TAURI_INTERNALS__: { metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } }, transformCallback: () => 1,
        invoke: (cmd: string, payload: unknown) => host.windowCaptureTest(cmd, payload) }, __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
    })
  })
  await page.clock.install()
  await page.goto('/')
  await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '梦幻助手' }).click()
  const menu = page.getByRole('navigation', { name: '梦幻助手二级导航' })
  await menu.getByRole('button', { name: '提醒助手' }).click()
  const capture = page.getByRole('region', { name: '窗口监听' })
  await expect(capture.getByRole('region', { name: '最近提醒' })).toBeVisible()
  const start = capture.getByRole('region', { name: '监听设置' }).getByRole('button', { name: '开始监听' })
  await expect(start).toBeDisabled()
  const filters = capture.getByRole('region', { name: '提醒类型' })
  await expect(filters.locator('img[src$="reminder-fengyao.webp"]')).toBeVisible()
  const stars = filters.getByRole('switch', { name: '二十八星宿提醒' })
  await expect(stars).not.toBeChecked()
  await stars.press('Space')
  await expect(stars).toBeChecked()
  await stars.press('Space')
  await filters.getByText('封妖地图 · 全部地图').press('Enter')
  await filters.getByRole('checkbox', { name: '建邺城' }).press('Space')
  await expect(filters.getByText('封妖地图 · 已选 1 个')).toBeVisible()
  await capture.getByRole('button', { name: '列出窗口' }).click()
  await capture.getByLabel('目标窗口').selectOption('7')
  await expect(start).toBeEnabled()
  expect(captures).toEqual([])
  await start.click()
  const result = capture.getByRole('listitem', { name: '封妖 · 建邺城' })
  await expect(result).toHaveCount(1)
  await page.clock.fastForward(4_100)
  await expect.poll(() => captures.length).toBe(2)
  await expect(result).toHaveCount(1)
  await expect(capture.getByRole('listitem', { name: '星宿 · 花果山' })).toHaveCount(0)
  await expect(result.getByText('[系统]少侠', { exact: false })).not.toBeVisible()
  await result.locator('summary').press('Enter')
  await expect(result.getByText('[系统]少侠', { exact: false })).toBeVisible()
  await result.getByRole('button', { name: '查看原文与候选' }).click()
  await expect(page.getByRole('region', { name: '文字匹配' })).toContainText('找到候选')
  await menu.getByRole('button', { name: '捉鬼助手' }).click()
  await expect(page.getByRole('region', { name: '任务地图' })).toBeVisible()
  await expect(page.getByRole('region', { name: '识别设置' })).toBeVisible()
  await expect.poll(() => releases).toEqual([13])
  await page.clock.fastForward(10_000)
  expect(captures).toEqual([13, 13])

  const ghost = page.getByRole('region', { name: '捉鬼助手', exact: true })
  const maps = ghost.getByRole('region', { name: '任务地图' })
  const startGhost = ghost.getByRole('button', { name: '开始识别' })
  await expect(startGhost).toBeDisabled()
  await ghost.getByRole('button', { name: '列出窗口' }).press('Enter')
  await ghost.getByLabel('监听窗口').selectOption('7')
  await startGhost.press('Enter')
  const oldMap = maps.getByRole('img', { name: '建邺城地图' })
  await expect(oldMap).toHaveAttribute('src', /game\/maps\/jianyecheng\.webp$/)
  await expect.poll(() => oldMap.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0)
  await expect(maps.getByRole('img', { name: '碗子山地图' })).toBeVisible()
  await expect(maps.getByText('官方 ±50', { exact: true })).toBeVisible()
  await expect(maps.getByText('高概率区域', { exact: true })).toBeVisible()
  await ghost.getByRole('switch', { name: '高概率区域' }).press('Space')
  await expect(maps.getByText('高概率区域', { exact: true })).toHaveCount(0)
  await expect(maps.getByText('官方 ±50', { exact: true })).toBeVisible()
  await ghost.getByText('识别原文', { exact: true }).press('Enter')
  await expect(ghost.getByText(/钟馗抓鬼/)).toBeVisible()
  noTask = true
  await page.clock.fastForward(4_100)
  await expect(maps.getByText('等待识别任务栏')).toBeVisible()
  await expect(oldMap).toHaveCount(0)
  await ghost.getByRole('button', { name: '停止识别' }).press('Enter')
  await expect.poll(() => releases).toEqual([13, 14])
  await expect(ghost.getByRole('button', { name: '列出窗口' })).toBeFocused()
  await menu.getByRole('button', { name: '提醒助手' }).click()
  await expect(capture.getByText('封妖地图 · 已选 1 个')).toBeVisible()
})
