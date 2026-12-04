import { expect, test } from '@playwright/test'

import type { CharacterDraft, CharacterProfile } from '../src/contracts/characters'

test('character editing reviews OCR candidates and saves versioned records in a narrow keyboard flow', async ({ page }) => {
  const records: CharacterProfile[] = []
  await page.exposeFunction('characterTestInvoke', (cmd: string, payload?: { draft?: CharacterDraft; expectedRevision?: number }) => {
    if (cmd === 'list_characters') return records.slice(0, 1)
    if (cmd === 'list_character_history') return records
    if (cmd === 'save_character' && payload?.draft) {
      expect(payload.expectedRevision).toBe(records.length)
      const saved = { draft: payload.draft, revision: records.length + 1, savedAt: '2026-11-02T10:00:00Z' }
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
        invoke: (cmd: string, payload: unknown) => host.characterTestInvoke(cmd, payload),
      },
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
    })
  })
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '梦幻助手' }).click()
  await page.getByRole('navigation', { name: '梦幻助手二级导航' }).getByRole('button', { name: '角色', exact: true }).press('Enter')
  const section = page.getByRole('region', { name: '角色', exact: true })
  await expect(section.getByText('暂无角色档案。')).toBeVisible()
  await section.getByRole('button', { name: '添加角色档案' }).press('Enter')
  const editor = page.getByRole('dialog', { name: '添加角色档案' })
  const name = editor.getByRole('textbox', { name: '角色名称' })
  await expect(name).toBeFocused()
  await editor.getByText('从 OCR 原文试填').press('Enter')
  await editor.getByLabel('角色截图识别原文').fill('名称：甲\n昵称：乙\n等级：175')
  await editor.getByRole('button', { name: '检查候选' }).click()
  await expect(editor.getByRole('status')).toContainText('未匹配到唯一')
  await editor.getByLabel('角色截图识别原文').fill('名 称 ： 少 侠\n等 级 ： 175')
  await editor.getByRole('button', { name: '检查候选' }).click()
  await expect(name).toHaveValue('')
  expect(records).toHaveLength(0)
  await editor.getByRole('button', { name: '使用候选填入表单' }).click()
  await expect(name).toHaveValue('少侠')
  await editor.getByRole('button', { name: '添加养成项目' }).click()
  await editor.getByLabel('项目名称 1').fill('速度')
  await editor.getByLabel('当前值 1').fill('123')
  await editor.getByRole('button', { name: '添加装备' }).click()
  await editor.getByLabel('装备名称 1').fill('合成灵饰')
  await editor.getByLabel('部位 1').selectOption('ring')
  await editor.getByLabel('装备等级 1').fill('100')
  await editor.getByRole('button', { name: '添加召唤兽' }).click()
  await editor.getByLabel('召唤兽名称 1').fill('合成召唤兽')
  await editor.getByLabel('召唤兽等级 1').fill('180')
  await editor.getByLabel('召唤兽技能 1').fill('必杀、连击，必杀')
  await editor.getByRole('button', { name: '保存角色档案' }).click()
  await expect(editor).not.toBeVisible()
  await expect(section.getByRole('region', { name: '当前角色档案' })).toContainText('175 级')
  expect(records[0].draft).toMatchObject({ name: '少侠', level: 175, metrics: [{ name: '速度', value: 123 }], equipment: [{ name: '合成灵饰', slot: 'ring', level: 100 }], pets: [{ name: '合成召唤兽', level: 180, skills: ['必杀', '连击'] }] })
  await section.getByRole('button', { name: '分享档案' }).click()
  const share = page.getByRole('dialog', { name: '分享角色档案' })
  await expect(share.getByRole('checkbox', { name: '在图片中显示服务器' })).not.toBeChecked()
  const download = page.waitForEvent('download')
  await share.getByRole('button', { name: '下载 PNG' }).click()
  expect((await download).suggestedFilename()).toBe('aye-character.png')
  await share.press('Escape')
  await section.getByRole('button', { name: '编辑档案' }).press('Enter')
  const edit = page.getByRole('dialog', { name: '编辑角色档案' })
  await edit.getByLabel('等级（可留空）').fill('')
  await edit.getByRole('button', { name: '保存角色档案' }).click()
  await expect(section.getByRole('region', { name: '当前角色档案' })).toContainText('等级未录')
  await section.getByRole('button', { name: '成长记录' }).click()
  const history = page.getByRole('dialog', { name: '成长记录' })
  await history.getByText(/第 1 版/).click()
  await expect(history.getByText('少侠 · 175 级 · 使用中')).toBeVisible()
  expect(await history.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
})
