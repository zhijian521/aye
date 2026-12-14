import { expect, test, type Page } from '@playwright/test'

import type { CharacterDraft, CharacterProfile } from '../src/contracts/characters'

async function mockCharacters(page: Page, records: CharacterProfile[], ocr?: () => string[][] | Promise<string[][]>) {
  const referenced = new Set<string>()
  await page.exposeFunction('characterTestInvoke', async (cmd: string, payload?: { id?: string; draft?: CharacterDraft; expectedRevision?: number }) => {
    if (cmd === 'list_point_cards') return { roles: [], sessions: [], unitCoins: 15000 }
    if (cmd === 'recognize_screenshot' && ocr) return {
      engine: 'mock', language: 'zh-Hans-CN', width: 600, height: 800,
      lines: (await ocr()).flatMap((row, y) => row.map((text, x) => ({ text, id: [x, y].join('-'),
        bounds: { x: 10 + x * 110, y: 8 + y * 40, width: 86, height: 28 },
      }))),
    }
    if (cmd === 'recognize_screenshot') return {
      engine: 'mock', language: 'zh-Hans-CN', width: 820, height: 340,
      lines: ['名称：测试角色', '等级：109', '速度：708', '攻击修炼等级：11/20修炼经验：30/1910', '强身术120', '为官之道105']
        .map((text, i) => ({ text, id: String(i), bounds: { x: 30, y: 50 * i, width: 300, height: 30 } })),
    }
    if (cmd === 'list_characters') return records.filter((p, i) => records.findIndex(v => v.draft.id === p.draft.id) === i)
    if (cmd === 'list_character_history') return records.filter(p => p.draft.id === payload?.id)
    if (cmd === 'remove_character' && payload?.id) {
      const current = records.find(p => p.draft.id === payload.id)
      expect(current).toBeDefined()
      expect(payload.expectedRevision).toBe(current?.revision)
      if (referenced.has(payload.id)) return 'character-referenced'
      records.splice(0, records.length, ...records.filter(p => p.draft.id !== payload.id))
      return null
    }
    if (cmd === 'save_character' && payload?.draft) {
      const previous = records.find(p => p.draft.id === payload.draft?.id)?.revision ?? 0
      expect(payload.expectedRevision).toBe(previous)
      const saved = { draft: payload.draft, revision: previous + 1, savedAt: '2026-11-02T10:00:00Z' }
      records.unshift(saved)
      return saved
    }
    return []
  })
  await page.addInitScript(() => {
    const host = window as unknown as { characterTestInvoke: (cmd: string, payload: unknown) => unknown }
    Object.assign(window, {
      isTauri: true,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: () => 1,
        invoke: async (cmd: string, payload: unknown) => {
          const result = await host.characterTestInvoke(cmd, payload)
          if (result === 'character-referenced') throw result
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
  await page.getByRole('navigation', { name: '梦幻助手二级导航' }).getByRole('button', { name: '角色档案', exact: true }).press('Enter')
  return page.getByRole('region', { name: '角色档案', exact: true })
}

test('character editing fills the draft from text and saves versioned records in a narrow keyboard flow', async ({ page }) => {
  const records: CharacterProfile[] = []
  await mockCharacters(page, records)
  await page.setViewportSize({ width: 700, height: 600 })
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
  await editor.getByRole('button', { name: '添加养成项目' }).click()
  await editor.getByLabel('项目名称 1').fill('速度')
  await editor.getByLabel('当前值 1').fill('123')
  await editor.getByRole('tab', { name: '装备', exact: true }).click()
  await editor.getByRole('button', { name: '添加装备' }).click()
  await editor.getByLabel('装备名称 1').fill('合成灵饰')
  await editor.getByLabel('部位 1').selectOption('ring')
  await editor.getByLabel('装备等级 1').fill('100')
  await editor.getByRole('tab', { name: '召唤兽', exact: true }).click()
  await editor.getByRole('button', { name: '添加召唤兽' }).click()
  await editor.getByLabel('召唤兽名称 1').fill('合成召唤兽')
  await editor.getByLabel('召唤兽等级 1').fill('180')
  await editor.getByLabel('召唤兽头像 1').selectOption('pet-12071')
  await editor.getByLabel('召唤兽详情 1').fill('成长：1.250')
  await editor.getByLabel('召唤兽技能 1').fill('必杀、连击，必杀、欣欣向荣、泡泡相伴（法）')
  await editor.getByRole('button', { name: '保存角色档案' }).click()
  await expect(editor).not.toBeVisible()
  await expect(section.getByRole('region', { name: '少侠的角色档案' })).toContainText('175 级')
  expect(records[0].draft).toMatchObject({ name: '少侠', level: 175, metrics: [{ name: '速度', value: 123 }], equipment: [{ name: '合成灵饰', slot: 'ring', level: 100 }], pets: [{ name: '合成召唤兽', details: '成长：1.250', portrait: 'pet-12071', level: 180, skills: ['必杀', '连击', '欣欣向荣', '泡泡相伴（法）'] }] })
  const profile = section.getByRole('region', { name: '少侠的角色档案' })
  await expect(profile.getByRole('tabpanel')).toContainText('123')
  await profile.getByRole('tab', { name: '装备', exact: true }).click()
  const gear = profile.getByRole('list', { name: '装备部位' })
  await expect(gear.getByRole('listitem')).toHaveCount(13)
  await expect(gear.getByLabel('装备摘要')).toContainText('宝石')
  const jade = gear.getByRole('button', { name: '录入玉魄·阳' })
  await jade.press('Enter')
  await expect(page.getByRole('dialog', { name: '编辑角色档案' }).getByLabel('部位 2', { exact: true })).toHaveValue('jade-yang')
  await page.keyboard.press('Escape')
  await expect(jade).toBeFocused()
  const ring = gear.getByRole('button', { name: '查看戒指：合成灵饰' })
  await expect(ring.locator('img')).toHaveAttribute('src', /lingshi\//)
  await expect.poll(() => ring.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  await ring.press('Enter')
  const item = page.getByRole('dialog', { name: '合成灵饰' })
  await expect(item).toContainText('100 级')
  await item.getByRole('button', { name: '编辑此项' }).press('Enter')
  const itemEditor = page.getByRole('dialog', { name: '编辑角色档案' })
  await expect(itemEditor.getByLabel('装备名称 1')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(ring).toBeFocused()
  await profile.getByRole('tab', { name: '装备', exact: true }).press('ArrowRight')
  await expect(profile.getByRole('tab', { name: '召唤兽', exact: true })).toBeFocused()
  await expect(profile.getByRole('img', { name: '必杀' })).toHaveAttribute('src', /pet-basic\//)
  const pet = profile.getByRole('button', { name: '查看 合成召唤兽 的详情' })
  for (const [image, path] of [
    [pet.locator('.pet-portrait img'), '/pet-portrait/pet-12071.png'],
    [profile.getByRole('img', { name: '欣欣向荣', exact: true }), '/pet-special/pet-special-449.png'],
    [profile.getByRole('img', { name: '泡泡相伴（法）', exact: true }), '/pet-special/pet-special-489.png'],
  ] as const) {
    await expect(image).toHaveAttribute('src', `/game/icons${path}`)
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  }
  await expect(pet.getByText('1.250')).toBeVisible()
  await expect(pet.getByText('1.250')).toHaveCSS('font-weight', '500')
  await profile.getByRole('tab', { name: '属性', exact: true }).click()
  await section.getByRole('button', { name: '分享档案' }).click()
  const share = page.getByRole('dialog', { name: '分享角色档案' })
  await expect(share.getByRole('checkbox', { name: '在图片中显示服务器' })).not.toBeChecked()
  const download = page.waitForEvent('download')
  await share.getByRole('button', { name: '下载 PNG' }).click()
  expect((await download).suggestedFilename()).toBe('aye-character.png')
  await share.press('Escape')
  await section.getByRole('button', { name: '编辑', exact: true }).press('Enter')
  const edit = page.getByRole('dialog', { name: '编辑角色档案' })
  await edit.getByLabel('等级（可留空）').fill('')
  await edit.getByRole('button', { name: '保存角色档案' }).click()
  await expect(section.getByRole('region', { name: '少侠的角色档案' })).toContainText('等级未录')
  await section.getByRole('button', { name: '成长记录' }).click()
  const history = page.getByRole('dialog', { name: '成长记录' })
  await history.getByText(/第 1 版/).click()
  await expect(history.getByText('少侠 · 175 级')).toBeVisible()
  expect(await history.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
})

test('reflective profile fills the workspace and scrolls below the fixed actions and tabs', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mockCharacters(page, [{
    draft: { id: 'p', name: '清溪', server: '紫禁城', school: '大唐官府', level: 109,
      metrics: [{ group: 'attributes', name: '速度', value: 0 }], equipment: [], pets: [] },
    revision: 1, savedAt: '2026-12-14T10:00:00Z',
  }])
  const section = await openRoster(page)
  const panel = section.getByRole('region', { name: '清溪的角色档案' })
  await expect(panel).toHaveClass(/\bis-glass\b/)
  const edit = panel.getByRole('button', { name: '编辑', exact: true })
  const tabs = panel.getByRole('tablist')
  const body = panel.getByRole('tabpanel')
  await expect(edit).toBeVisible()
  await expect(body.getByText('0', { exact: true })).toHaveCSS('font-weight', '500')
  await expect(body.getByText('—', { exact: true }).first()).toHaveCSS('font-weight', '400')
  for (const viewport of [{ width: 1400, height: 900 }, { width: 700, height: 600 }]) {
    await page.setViewportSize(viewport)
    await expect.poll(() => panel.evaluate(el => {
      const parent = el.parentElement!
      return Math.abs(el.getBoundingClientRect().bottom - parent.getBoundingClientRect().bottom)
    })).toBeLessThan(1)
    await expect.poll(() => section.evaluate(el => el.scrollHeight - el.clientHeight)).toBe(0)
    const button = (await edit.boundingBox())!
    const header = (await panel.locator('header').boundingBox())!
    expect(Math.abs(button.x + button.width - header.x - header.width)).toBeLessThan(1)
  }
  await edit.click()
  const editor = page.getByRole('dialog', { name: '编辑角色档案' })
  const scrollbar = await editor.locator('.draft-card').evaluate(el => ({
    scrollable: el.scrollHeight > el.clientHeight,
    arrow: getComputedStyle(el, '::-webkit-scrollbar-button').display,
    track: getComputedStyle(el, '::-webkit-scrollbar-track').backgroundColor,
    thumb: getComputedStyle(el, '::-webkit-scrollbar-thumb').backgroundColor,
    accent: getComputedStyle(el.querySelector('.reading input')!).color,
  }))
  expect(scrollbar).toMatchObject({ scrollable: true, arrow: 'none', track: 'rgba(0, 0, 0, 0)', thumb: scrollbar.accent })
  await editor.press('Escape')
  const position = await tabs.boundingBox()
  await body.press('End')
  await expect.poll(() => body.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
  expect(await tabs.boundingBox()).toEqual(position)
  await panel.getByRole('tab', { name: '师门' }).click()
  await expect.poll(() => body.evaluate(el => el.scrollTop)).toBe(0)
  expect(await tabs.boundingBox()).toEqual(position)
})

test('quick editing, hover previews and asset switching keep a single draft until save', async ({ page }) => {
  const records: CharacterProfile[] = [{
    draft: { id: 'p', name: '清溪', school: '大唐官府', server: '', level: 109,
      metrics: [{ group: 'attributes', name: '速度', value: 0 }], pets: [],
      equipment: [{ name: '金麟绕', slot: 'ring', details: '防御:+25\n备注：保留\n防御：+5' }] },
    revision: 1, savedAt: '2026-12-14T10:00:00Z',
  }]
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
  const ring = section.getByRole('button', { name: '查看戒指：金麟绕' })
  await ring.hover()
  await expect(page.getByRole('tooltip')).toContainText('备注：保留')
  await section.getByRole('button', { name: '编辑', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '编辑角色档案' })
  const left = (await dialog.locator('.paste-area').boundingBox())!
  const right = (await dialog.locator('.draft-card').boundingBox())!
  expect(left.x + left.width).toBeLessThan(right.x)
  await dialog.getByRole('tab', { name: '装备' }).click()
  await dialog.getByLabel('防御', { exact: true }).fill('+30')
  await dialog.getByRole('button', { name: '录入项链' }).click()
  await dialog.getByLabel('装备名称 2').fill('云链')
  await dialog.getByLabel('灵力', { exact: true }).fill('+20')
  await dialog.getByRole('button', { name: '金麟绕', exact: true }).click()
  await expect(dialog.getByLabel('装备详情 1')).toHaveValue('防御:+30\n备注：保留\n防御：+5')
  expect(records[0].draft.equipment).toHaveLength(1)
  await dialog.getByRole('button', { name: '保存角色档案' }).click()
  await expect(dialog).toBeHidden()
  expect(records[0].draft.equipment[1]).toMatchObject({ name: '云链', slot: 'necklace', details: '灵力：+20' })
})

test('profile hides unrecorded assists, shows maximum pet HP and groups equipment on hover and focus', async ({ page }) => {
  await mockCharacters(page, [{ revision: 1, savedAt: '2026-12-14T00:00:00Z', draft: {
    id: 'stats', name: '青竹', school: '大唐官府', server: '', level: 130,
    metrics: [{ group: 'life-skills', name: '强身术', value: 0 }],
    pets: [{ name: '青鸟', details: '气血：1200/2500/3500\n魔法：150/300\n成长：1.253' }],
    equipment: [{ slot: 'armor', name: '蝉翼金丝甲', level: 130,
      details: '耐久度：142\n防御：+229\n力量：+28\n敏捷：+12\n锻炼：4\n镶嵌宝石：光芒石\n特技：罗汉金钟\n特效：易修理\n套装效果：变身术之夜罗刹\n开运孔数：1孔/5孔' },
    { slot: 'bracelet', name: '墨影扣', level: 100, details: '抵抗封印等级：+23\n防御：+21 [+24]\n防御：+10 [+12]\n精炼：3' }],
  } }])
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const section = await openRoster(page)
  const panel = section.getByRole('tabpanel')
  await expect(panel.getByText('资源', { exact: true })).toHaveCSS('font-weight', '400')
  expect(await panel.locator('h3').first().evaluate(el => getComputedStyle(el, '::after').content)).toBe('none')
  await section.getByRole('tab', { name: '辅助' }).click()
  await expect(panel.getByRole('button')).toHaveCount(1)
  await expect(panel.getByRole('button', { name: '修改强身术，当前 0' })).toBeVisible()
  await expect(panel.getByText('剧情技能')).toHaveCount(0)
  await section.getByRole('tab', { name: '召唤兽' }).click()
  const pet = panel.getByRole('button', { name: '查看 青鸟 的详情' })
  await expect(pet.getByText('3500', { exact: true })).toBeVisible()
  await pet.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('气血：3500')
  await expect(dialog).toContainText('魔法：150/300')
  await dialog.press('Escape')
  await section.getByRole('tab', { name: '装备' }).click()
  const gear = panel.getByRole('button', { name: '查看衣服：蝉翼金丝甲' })
  const tip = page.getByRole('tooltip')
  await gear.hover()
  await expect(tip.locator('dt')).toHaveText(['基础', '附加', '特技', '特效', '套装效果', '锻炼', '镶嵌宝石', '开运孔数', '状态'])
  await expect(tip.locator('.skill')).toContainText('罗汉金钟')
  await expect(tip.locator('.status')).toContainText('142')
  const bounds = (await tip.boundingBox())!
  expect(bounds.x).toBeGreaterThanOrEqual(0)
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(600)
  await gear.click()
  await expect(dialog.locator('.suit')).toContainText('变身术之夜罗刹')
  await expect(tip).toHaveCount(0)
  await dialog.press('Escape')
  const bracelet = panel.getByRole('button', { name: '查看手镯：墨影扣' })
  await bracelet.focus()
  await expect(tip.locator('.extra .item')).toHaveCount(2)
  await expect(tip.locator('small')).toHaveText(['[+24]', '[+12]'])
  await bracelet.press('Escape')
  await expect(tip).toHaveCount(0)
  await expect(bracelet).toBeFocused()
})

test('roster keeps identity across rapid switching, cancellation, reopen and guarded deletion', async ({ page }) => {
  const records: CharacterProfile[] = ['紫禁城', '长安城', '长安城'].map((server, i) => ({
    draft: { id: `p${i}`, name: '清溪', server, school: '大唐官府', level: 175 - i,
      metrics: [{ group: 'attributes', name: '速度', value: 700 + i }], equipment: [], pets: [] },
    revision: 1, savedAt: '2026-12-14T10:00:00Z',
  }))
  const referenced = await mockCharacters(page, records)
  const section = await openRoster(page)
  const first = section.getByRole('radio', { name: '清溪 · 紫禁城' })
  const second = section.getByRole('radio', { name: '清溪 · 长安城 · p1' })
  const panel = section.getByRole('region', { name: '清溪的角色档案' })
  await expect(first).toBeChecked()
  const roster = section.getByRole('radiogroup', { name: '切换角色' })
  await expect(roster).toHaveClass(/segmented-control/)
  await expect(section.getByRole('radiogroup')).toHaveCount(1)
  await expect(section.getByRole('button', { name: /仓库|归档角色|恢复角色/ })).toHaveCount(0)
  const original = await panel.elementHandle()
  await first.press('ArrowRight')
  await expect(second).toBeFocused()
  await panel.getByRole('tab', { name: '师门' }).click()
  await section.getByRole('radiogroup', { name: '切换角色' }).evaluate(group => {
    const inputs = group.querySelectorAll('input')
    for (const i of [2, 0, 1, 2, 0]) inputs[i].click()
  })
  await expect(panel.getByRole('tabpanel')).toContainText('700')
  await expect(panel.getByRole('tabpanel')).not.toContainText('702')
  await second.check()
  await expect(panel.getByRole('tab', { name: '师门' })).toHaveAttribute('aria-selected', 'true')
  expect(await original!.evaluate(el => el.isConnected)).toBe(true)
  const editor = page.getByRole('dialog', { name: '编辑角色档案' })
  const edit = panel.getByRole('button', { name: '编辑', exact: true })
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
  const renamed = section.getByRole('region', { name: '晴川的角色档案' })
  await expect(renamed).toContainText('云间 · ID 12345678901234567890')
  expect(records[0].draft).toMatchObject({ id: 'p1', name: '晴川', guild: '云间', gameId: '12345678901234567890' })
  const dialog = page.getByRole('dialog')
  const remove = renamed.getByRole('button', { name: '删除角色' })
  await remove.click()
  await expect(dialog).toContainText('晴川 · 长安城')
  await expect(dialog).toContainText('无法撤销')
  await dialog.getByRole('button', { name: '取消' }).click()
  await expect(remove).toBeFocused()
  await page.setViewportSize({ width: 700, height: 600 })
  await openRoster(page)
  await expect(section.getByRole('radio', { name: '晴川 · 长安城' })).toBeChecked()
  await expect(renamed).toContainText('云间')
  expect(await section.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  referenced.add('p1')
  await remove.click()
  await dialog.getByRole('button', { name: '确认删除' }).click()
  await expect(dialog.getByRole('alert')).toContainText('请先解除关联')
  await page.keyboard.press('Escape')
  await expect(remove).toBeFocused()
  await renamed.getByRole('button', { name: '编辑', exact: true }).click()
  await gameId.fill('')
  await save.click()
  await expect(editor).not.toBeVisible()
  expect(records[0].draft.gameId).toBeUndefined()
  expect(records[0].draft.id).toBe('p1')
  referenced.clear()
  await remove.click()
  await dialog.getByRole('button', { name: '确认删除' }).click()
  await expect(renamed).not.toBeVisible()
  await expect(panel).toBeVisible()
  expect(records.map(p => p.draft.id)).toEqual(['p0', 'p2'])
  await expect(first).toBeChecked()
  for (const count of [2, 1]) {
    await expect(roster.getByRole('radio')).toHaveCount(count)
    await panel.getByRole('button', { name: '删除角色' }).press('Enter')
    await dialog.getByRole('button', { name: '确认删除' }).click()
  }
  await expect(section.getByRole('button', { name: '角色', exact: true })).toBeFocused()
  await expect(section.locator('.surface-panel, .roster-track')).toHaveCount(0)
  const empty = section.getByText('暂无角色', { exact: true })
  await expect(empty).toBeVisible()
  const box = (await empty.boundingBox())!
  const area = (await section.boundingBox())!
  expect(Math.abs(box.x + box.width / 2 - area.x - area.width / 2)).toBeLessThan(1)
  expect(Math.abs(box.y + box.height / 2 - area.y - area.height / 2)).toBeLessThan(32)
  expect(records).toHaveLength(0)
})

test('the editor accepts pasted screenshots without extra clicks and leaves text pastes alone', async ({ page }) => {
  const records: CharacterProfile[] = []
  await mockCharacters(page, records)
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const section = await openRoster(page)
  await section.getByRole('button', { name: '角色', exact: true }).press('Enter')
  const editor = page.getByRole('dialog', { name: '添加角色档案' })
  const name = editor.getByLabel('角色名称', { exact: true })
  await expect(name).toBeFocused()
  const paste = (width: number) => page.evaluate(async w => {
    const clipboardData = new DataTransfer()
    if (w) {
      const canvas = document.createElement('canvas')
      canvas.width = w
      const blob = await new Promise<Blob>(resolve => canvas.toBlob(image => resolve(image!)))
      clipboardData.items.add(new File([blob], 'screen.png', { type: 'image/png' }))
    } else clipboardData.setData('text/plain', '普通文字')
    const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
    document.activeElement!.dispatchEvent(event)
    return event.defaultPrevented
  }, width)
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
  expect(await editor.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await editor.getByRole('button', { name: '清除截图' }).click()
  await expect(name).toHaveValue('测试角色')
  await expect(preview).toHaveCount(0)
  expect(await paste(305)).toBe(true)
  await expect(preview).toHaveJSProperty('naturalWidth', 305)
  await editor.getByRole('button', { name: '取消', exact: true }).click()
  expect(await paste(300)).toBe(false)
  expect(records).toHaveLength(0)
})

test('editing the draft while OCR is pending protects manual changes', async ({ page }) => {
  let finish!: (rows: string[][]) => void
  const pending = new Promise<string[][]>(resolve => { finish = resolve })
  await mockCharacters(page, [], () => pending)
  const section = await openRoster(page)
  await section.getByRole('button', { name: '角色', exact: true }).click()
  const editor = page.getByRole('dialog', { name: '添加角色档案' })
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1])
  await editor.locator('input[type=file]').setInputFiles({ name: 'panel.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
  const save = editor.getByRole('button', { name: '保存角色档案' })
  await expect(save).toBeDisabled()
  const speed = editor.getByLabel('速度', { exact: true })
  await speed.fill('999')
  finish([['速度：321']])
  await expect(editor.getByText('已保留手动修改，本次截图未填入。')).toBeVisible()
  await expect(save).toBeEnabled()
  await expect(speed).toHaveValue('999')
})

test('panel layout pairs levels, preserves resources and isolates pet and equipment imports', async ({ page }) => {
  let rows = [['人物属性'], ['名称', '青竹', '等级', '120'], ['帮派', '云间', '帮贡', '20'], ['门派', '凌波城', '门贡', '32'],
    ['气血', '3010/3420/3600'], ['魔法', '8171817', '活力', '745/890'], ['伤害', '1200', '体质', '110'], ['经验', '120000/240000']]
  const records: CharacterProfile[] = []
  await mockCharacters(page, records, () => rows)
  const section = await openRoster(page)
  await section.getByRole('button', { name: '角色', exact: true }).click()
  const editor = page.getByRole('dialog', { name: '添加角色档案' })
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1])
  const scan = () => editor.locator('input[type=file]').setInputFiles({ name: 'panel.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
  await editor.getByRole('tab', { name: '修炼' }).click()
  await scan()
  await expect(editor.getByRole('tab', { name: '属性' })).toHaveAttribute('aria-selected', 'true')
  for (const [key, value] of Object.entries({ 角色名称: '青竹', 当前经验: '120000', 升级所需经验: '240000', 帮派: '云间', 门派: '凌波城', 气血: '3600', 魔法: '817', 活力: '890', 体质: '110' })) {
    await expect(editor.getByLabel(key, { exact: true })).toHaveValue(value)
  }
  await expect(editor.locator('.experience')).toContainText('50%')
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
  rows = [['召唤兽属性'], ['青鸟'], ['110级'], ['青鸟', '改名'], ['气血', '2170/4238'], ['攻击', '2150'], ['攻击资质', '1450'], ['成', '长', '1.255']]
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
  expect(records[0].draft.metrics.some(m => m.value === 2150)).toBe(false)
  expect(records[0].draft.name).toBe('青·竹')
  const experience = section.getByRole('button', { name: /人物经验/ })
  await expect(experience).toContainText('300000')
  await expect(experience).toContainText('240000')
  await experience.press('Enter')
  const quick = page.getByRole('dialog', { name: '快速修改 · 人物经验' })
  await expect(quick.getByLabel('当前经验')).toBeFocused()
  await quick.getByLabel('当前经验').fill('0')
  await expect(quick.locator('.percent')).toHaveText('0%')
  await quick.getByLabel('升级所需经验').fill('0')
  await expect(quick.locator('.percent')).toHaveCount(0)
  await quick.getByLabel('升级所需经验').fill('600000')
  await quick.getByRole('button', { name: '保存', exact: true }).click()
  await expect(experience).toContainText('600000')
  await expect(experience).toContainText('0%')
})

test('profile metric imports guard identity, preserve zero, and feed the calculator without writing trials back', async ({ page }) => {
  const records: CharacterProfile[] = [{ revision: 1, savedAt: '2026-12-14T00:00:00Z', draft: {
    id: 'review', name: '测试角色', school: '大唐官府', server: '甲区', gameId: '12345', level: 109,
    equipment: [], pets: [], metrics: [{ group: 'attributes', name: '速度', value: 610 }, { group: 'attributes', name: '帮贡', value: 10 }],
  } }]
  await mockCharacters(page, records)
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const section = await openRoster(page)
  const editor = page.getByRole('dialog', { name: '编辑角色档案' })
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
  for (const [key, value] of Object.entries({ 法伤: '2000', 法防: '1200', 气血: '1234567', 伤害: '', 防御: '' })) {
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
  await source.fill('攻击修炼 等级：11/20 修炼经验：30/1910\n防御修炼 等级：0/20\n速度 123\n速度 456\n气血 123/456')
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
  await editor.locator('input[type=file]').setInputFiles({ name: 'role.png', mimeType: 'image/png', buffer: Buffer.from(screenshot, 'base64') })
  await expect(editor.getByRole('img', { name: '角色截图预览' })).toBeVisible()
  await expect(editor.getByRole('textbox', { name: '速度', exact: true })).toHaveValue('708')
  await editor.getByLabel('帮贡', { exact: true }).fill('')
  await editor.getByLabel('气血', { exact: true }).fill('0')
  await editor.getByRole('tab', { name: '修炼' }).click()
  await expect(editor.getByLabel('攻击修炼', { exact: true })).toHaveValue('11')
  await editor.getByLabel('攻击控制力', { exact: true }).fill('7')
  await editor.getByRole('tab', { name: '辅助' }).click()
  await expect(editor.getByLabel('强身术', { exact: true })).toHaveValue('120')
  await editor.getByLabel('强身术', { exact: true }).fill('90')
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
  await editor.getByLabel('门派', { exact: true }).fill('龙宫')
  await editor.getByRole('tab', { name: '师门' }).click()
  await expect(editor.getByRole('textbox', { name: '九龙诀' })).toHaveValue('')
  await expect(editor.getByRole('textbox', { name: /项目名称/ })).toHaveValue('为官之道')
  await editor.getByRole('button', { name: '取消', exact: true }).click()
  await page.getByRole('navigation', { name: '梦幻助手二级导航' }).getByRole('button', { name: '工具箱', exact: true }).click()
  await page.getByRole('region', { name: '工具箱', exact: true }).getByRole('button', { name: '养成计算器', exact: true }).click()
  await page.getByRole('radio', { name: '综合计算' }).press('Space')
  for (const [name, value] of [['攻击修炼', '11'], ['攻击控制力', '7'], ['强身术', '90'], ['为官之道', '106']]) {
    await expect(page.getByLabel(`${name}当前`, { exact: true })).toHaveValue(value)
  }
  await page.getByLabel('攻击修炼目标').fill('13')
  expect(records).toHaveLength(2)
  expect(records[0].draft.metrics).toContainEqual({ group: 'training', name: '攻击修炼', value: 11 })
})

test('slot catalog and pet skills keep previous snapshots independent even when images are missing', async ({ page }) => {
  const records: CharacterProfile[] = [{ revision: 1, savedAt: '2026-10-03T03:04:00Z', draft: {
    id: 'growth', name: '清溪', server: '', school: '', level: 90,
    metrics: [{ group: 'attributes', name: '速度', value: 0 }], equipment: [], pets: [],
  } }]
  const original = structuredClone(records[0])
  await mockCharacters(page, records)
  await page.route('**/game/icons/**', route => route.abort())
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const section = await openRoster(page)
  await section.getByRole('tab', { name: '装备' }).click()
  await section.getByRole('button', { name: '录入戒指' }).press('Enter')
  const dialog = page.getByRole('dialog', { name: '编辑角色档案' })
  await dialog.getByText('从部位图鉴选择').press('Enter')
  await dialog.getByLabel('搜索图鉴').fill('金麟绕')
  await dialog.getByLabel('搜索图鉴').press('Enter')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: /金麟绕/ }).press('Enter')
  await expect(dialog.getByText('从部位图鉴选择')).toBeFocused()
  await expect(dialog.getByLabel('装备名称 1')).toHaveValue('金麟绕')
  await expect(dialog.getByLabel('装备等级 1')).toHaveValue('100')
  await dialog.getByLabel('装备详情 1').fill('特效：简易\n精炼：6')
  await dialog.getByRole('button', { name: '保存角色档案' }).click()
  const ring = section.getByRole('button', { name: '查看戒指：金麟绕' })
  await expect(ring.getByText('金麟绕')).toBeVisible()
  await expect(ring.locator('img')).toHaveCount(0)
  await expect(section.getByLabel('装备摘要')).toContainText('戒6')
  await expect(section.getByLabel('装备摘要')).toContainText('头—')
  await section.getByRole('tab', { name: '召唤兽' }).click()
  await section.getByRole('button', { name: '添加召唤兽' }).press('Enter')
  await expect(dialog.getByLabel('召唤兽名称 1')).toBeFocused()
  await dialog.getByLabel('召唤兽名称 1').fill('戒指')
  await dialog.getByLabel('召唤兽详情 1').fill('气血：3500\n成长:1.250')
  await dialog.getByLabel('召唤兽头像 1').selectOption('pet-12071')
  await dialog.getByText('从技能图鉴选择').click()
  await dialog.getByLabel('搜索图鉴').fill('必杀')
  await dialog.getByRole('button', { name: '必杀', exact: true }).click()
  await expect(dialog.getByLabel('召唤兽技能 1')).toHaveValue('必杀')
  await dialog.getByRole('button', { name: '移除技能 必杀' }).click()
  await expect(dialog.getByLabel('召唤兽技能 1')).toHaveValue('')
  await dialog.getByLabel('召唤兽技能 1').fill('必杀、临时技能、必杀')
  await dialog.getByRole('tab', { name: '属性' }).click()
  await dialog.getByLabel('等级（可留空）').fill('95')
  await dialog.getByLabel('速度', { exact: true }).fill('')
  await dialog.getByRole('button', { name: '保存角色档案' }).click()
  const pet = section.getByRole('button', { name: '查看 戒指 的详情' })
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
  await section.getByRole('button', { name: '成长记录' }).click()
  const history = page.getByRole('dialog', { name: '成长记录' })
  await expect(history.getByText('所选版本没有差异。')).toBeVisible()
  await history.getByLabel('起始版本').selectOption('1')
  await expect(history.getByText('+5', { exact: true })).toBeVisible()
  await expect(history.locator('.change').filter({ hasText: '速度' })).toHaveText(/0\s*→\s*—/)
  await expect(history.locator('.changes')).toContainText('金麟绕')
  await expect(history.locator('.changes')).toContainText('临时技能')
  await history.getByLabel('对比版本').selectOption('2')
  await expect(history.locator('.changes')).not.toContainText('临时技能')
  expect(await history.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
})

test('sharing exports the reviewed PNG, excludes private fields and permits clipboard retry', async ({ page }) => {
  await mockCharacters(page, [{ revision: 1, savedAt: '2026-11-02T10:00:00Z', draft: {
    id: 'private-role', gameId: '98765432', guild: '私人帮派', name: '清溪', server: '测试区服', school: '', level: 120,
    metrics: [], equipment: [{ name: '芙蓉戒', slot: 'ring', details: '私人备注' }],
    pets: [{ name: '小青', skills: ['夜战'], details: '不要分享', portrait: 'pet-2001' }],
  } }])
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
    Object.defineProperty(navigator, 'clipboard', { value: { async write([item]: ClipboardItem[]) {
      if (++attempts === 1) throw new Error('denied')
      const png = await item.getType('image/png')
      const canvas = document.querySelector<HTMLCanvasElement>('.preview canvas')!
      const expected = new Uint8Array(await (await fetch(canvas.toDataURL())).arrayBuffer())
      const bytes = new Uint8Array(await png.arrayBuffer())
      if (bytes.length !== expected.length || bytes.some((value, i) => value !== expected[i])) throw new Error('stale image')
    } } })
  })
  const section = await openRoster(page)
  const share = page.getByRole('dialog', { name: '分享角色档案' })
  await section.getByRole('button', { name: '分享档案' }).click()
  const preview = share.locator('canvas')
  await expect(preview).toHaveAttribute('data-drawn', /芙蓉戒.*小青.*夜战/)
  await expect(preview).not.toHaveAttribute('data-drawn', /测试区服|private-role|98765432|私人|不要分享|pet-2001/)
  await share.getByRole('checkbox').check()
  await expect(preview).toHaveAttribute('data-drawn', /测试区服/)
  await expect(preview).not.toHaveAttribute('data-drawn', /private-role|98765432|私人|不要分享|pet-2001/)
  const copy = share.getByRole('button', { name: '复制图片' })
  await copy.click()
  await expect(share.getByRole('status')).toContainText('未能复制')
  await copy.click()
  await expect(share.getByRole('status')).toContainText('已复制')
  await share.press('Escape')
  await section.getByRole('button', { name: '分享档案' }).click()
  await expect(share.getByRole('checkbox')).not.toBeChecked()
  await expect(preview).toHaveAttribute('data-drawn', /清溪/)
  await expect(preview).not.toHaveAttribute('data-drawn', /测试区服/)
})
