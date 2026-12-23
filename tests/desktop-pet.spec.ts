import { expect, test, type Page } from '@playwright/test'
import { rail, useDesktopShell } from './fixtures/workbench'
import type { PetAction, PetDrop } from '../src/contracts/pet'
import { compactViewport, minimumViewport } from './fixtures/desktop-viewport'
import { PetBehavior } from '../src/features/settings/pet-behavior'

async function settings(page: Page) {
  await page.goto('/')
  await rail(page).getByRole('button', { name: '设置', exact: true }).click()
  if (page.viewportSize()?.width === minimumViewport.width) {
    await rail(page).getByRole('button', { name: '通用', exact: true }).click()
  }
  await expect(page.getByRole('region', { name: '外观主题' })).toBeVisible()
  return page.getByRole('switch', { name: '桌面黑猫' })
}

test('the web workbench does not offer a native pet', async ({ page }) => {
  await expect(await settings(page)).toHaveCount(0)
})

test('desktop cat restores the preference and rolls back failed changes', async ({ page }) => {
  await useDesktopShell(page)
  await page.setViewportSize(minimumViewport)
  const calls: boolean[] = []
  await page.exposeFunction('recordPet', (enabled: boolean) => calls.push(enabled))
  await page.addInitScript(() => {
    const host = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (name: string, args: { enabled: boolean }) => Promise<unknown> }
      recordPet: (enabled: boolean) => Promise<number>
    }
    const invoke = host.__TAURI_INTERNALS__.invoke
    host.__TAURI_INTERNALS__.invoke = async (name, args) => {
      if (name !== 'configure_pet') return invoke(name, args)
      if (await host.recordPet(args.enabled) === 1) throw Error('unavailable')
    }
  })
  const toggle = await settings(page)
  await expect(toggle).not.toBeChecked()
  await toggle.press('Space')
  await expect(page.getByText('未能更新桌面黑猫，请重试。')).toBeVisible()
  await expect(toggle).not.toBeChecked()
  await expect(toggle).toBeFocused()
  await toggle.press('Space')
  await expect(toggle).toBeChecked()
  await expect(toggle).toHaveAttribute('aria-disabled', 'false')
  await page.reload()
  await expect.poll(() => calls).toEqual([true, true, true])
  await rail(page).getByRole('button', { name: '设置', exact: true }).click()
  await rail(page).getByRole('button', { name: '通用', exact: true }).click()
  await toggle.press('Space')
  await expect(toggle).not.toBeChecked()
  await expect.poll(() => calls).toEqual([true, true, true, false])
})

test('the 88px cat keeps a clear outline and legible whiskers while breathing', async ({ page }) => {
  await page.setViewportSize({ width: 88, height: 88 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/pet.html')
  await expect(page.locator('svg')).toHaveCSS('filter', 'none')
  await expect(page.locator('.outline')).toHaveCount(3)
  for (const outline of await page.locator('.outline').all()) await expect(outline).toBeVisible()
  const measure = (time: number) => page.locator('.whiskers').evaluate((path: SVGPathElement, ms) => {
    for (const animation of document.getAnimations()) {
      animation.pause()
      animation.currentTime = ms
    }
    const matrix = path.getScreenCTM()!
    const stroke = parseFloat(getComputedStyle(path).strokeWidth)
    return { height: path.getBoundingClientRect().height, stroke: stroke * matrix.d }
  }, time)
  const rest = await measure(0)
  const inhale = await measure(2000)
  expect(rest.stroke).toBeGreaterThanOrEqual(.5)
  expect(inhale.height).toBeGreaterThan(rest.height)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(page.locator('.cat')).toHaveCSS('animation-name', 'none')
})

test('idle looks yield to movement, sleep and drag take priority over incidental actions', () => {
  const pet = new PetBehavior(0)
  pet.update(18000, .8, true, false, 0)
  expect(pet.action).toMatch(/^ear-/)
  pet.update(24000, 2, false, false, 0)
  expect(pet.action).toMatch(/^look-/)
  pet.update(24100, 2, true, false, 0)
  expect(pet.action).toBeUndefined()
  pet.update(84100, 2, false, true, -1)
  expect(pet.mood).toBe('sleeping')
  expect(pet.tucked).toBe(-1)
  pet.update(84200, .8, true, false, -1)
  expect(pet.mood).toBe('waking')
  expect(pet.tucked).toBe(0)
  pet.update(84900, 1.2, true, false, -1)
  expect(pet.mood).toBe('awake')
  expect(pet.near).toBe(true)
  pet.update(85000, 2, true, false, -1)
  expect(pet.tucked).toBe(0)
  pet.update(85700, 2, false, false, -1)
  expect(pet.tucked).toBe(-1)
  pet.carry(85800)
  pet.update(85900, 2, true, true, -1)
  expect(pet.tucked).toBe(0)
  expect(pet.mood).toBe('carried')
  pet.release(86000)
  pet.update(86500, 2, false, false, 1)
  expect(pet.mood).toBe('awake')
  expect(pet.tucked).toBe(0)
  pet.update(87000, 2, false, false, 1)
  expect(pet.tucked).toBe(1)
})

async function openCat(page: Page) {
  const calls: string[] = []
  const drops: PetDrop[] = []
  await page.setViewportSize({ width: 88, height: 88 })
  await page.exposeFunction('petInvoke', (name: string, args: { finish?: boolean; content?: PetDrop }) => {
    if (name === 'pet_gaze') return gaze
    if (args?.content) drops.push(args.content)
    calls.push(name === 'move_pet' && args.finish ? 'drop' : name)
  })
  await page.addInitScript(() => {
    Object.assign(window, {
      isTauri: true,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'pet' }, currentWebview: { label: 'pet' } },
        invoke: (window as unknown as { petInvoke: unknown }).petInvoke,
      },
    })
  })
  let gaze: [number, number, boolean, number] = [-3, 1, false, 0]
  await page.goto('/pet.html')
  const cat = page.getByRole('button', { name: 'Aye' })
  await expect(page.locator('.pupils').first()).toHaveAttribute('style', /translate\(-7/)
  return { cat, calls, drops, setGaze(value: typeof gaze) { gaze = value } }
}

test('only a return stroke on the forehead makes the cat smile', async ({ page }) => {
  const { cat, calls, setGaze } = await openCat(page)
  setGaze([.2, -.25, false, 0])
  await expect(cat).toHaveAttribute('data-near', '')
  for (const x of [20, 62, 24]) await page.mouse.move(x, 72)
  await page.mouse.move(20, 22)
  await page.mouse.move(62, 22)
  await expect(cat).toHaveAttribute('data-mood', 'awake')
  await page.mouse.move(24, 22)
  await expect(cat).toHaveAttribute('data-mood', 'happy')
  await expect(page.locator('.lids')).toHaveCSS('opacity', '1')
  await expect(cat).toHaveAttribute('data-mood', 'awake')
  expect(calls).toEqual([])
})

test('a tucked cat wakes in two steps and clicking it still opens the workspace', async ({ page }) => {
  const { cat, calls, setGaze } = await openCat(page)
  setGaze([3, 0, true, 1])
  await expect(cat).toHaveAttribute('data-dock', '1')
  await expect(cat).toHaveAttribute('data-mood', 'sleeping')
  await expect(page.locator('.lids')).toHaveCSS('opacity', '1')
  await cat.click({ position: { x: 68, y: 44 } })
  await expect.poll(() => calls).toEqual(['open_pet_main'])
  setGaze([.2, 0, false, 1])
  await expect(cat).toHaveAttribute('data-mood', 'waking')
  await expect(page.locator('.lid-right')).toHaveCSS('visibility', 'hidden')
  await expect(cat).toHaveAttribute('data-dock', '0')
  await expect(cat).toHaveAttribute('data-mood', 'awake')
  setGaze([2, 0, false, -1])
  await expect(cat).toHaveAttribute('data-dock', '-1')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(cat).toHaveAttribute('data-dock', '0')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect(cat).toHaveAttribute('data-dock', '-1')
})

test('the isolated cat follows the cursor, distinguishes drag and honors reduced motion', async ({ page }) => {
  const { cat, calls } = await openCat(page)
  await page.mouse.move(40, 40)
  await page.mouse.down()
  await page.mouse.move(55, 44)
  await expect(cat).toHaveAttribute('data-mood', 'carried')
  await page.mouse.up()
  await expect(cat).toHaveAttribute('data-mood', 'landing')
  await cat.click()
  await cat.press('Enter')
  await expect.poll(() => calls).toEqual(['move_pet', 'drop', 'open_pet_main', 'open_pet_main'])
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(page.locator('.pupils').first()).toHaveAttribute('style', /translate\(-40px, 10px\)/)
  await expect(page.locator('.eyes')).toHaveCSS('animation-name', 'none')
})

test('cat requests native menus and reads only bounded inline drop content', async ({ page }) => {
  const { cat, calls, drops } = await openCat(page)
  await cat.click({ button: 'right' })
  await cat.press('Shift+F10')
  await expect.poll(() => calls).toEqual(['show_pet_menu', 'show_pet_menu'])
  await expect(cat).toBeFocused()
  await cat.evaluate(async button => {
    async function drop(file?: File) {
      const dataTransfer = new DataTransfer()
      if (file) dataTransfer.items.add(file)
      else dataTransfer.setData('text/plain', '只预览')
      const event = new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true })
      button.dispatchEvent(event)
      if (!event.defaultPrevented) throw Error('unexpected navigation')
    }
    await drop()
    await drop(new File(['# hello'], 'note.md'))
    await drop(new File(['bad'], 'app.exe'))
    await drop(new File(['a'.repeat(65537)], 'big.txt'))
    const original = File.prototype.arrayBuffer
    File.prototype.arrayBuffer = () => Promise.reject(new DOMException('Denied', 'NotReadableError'))
    await drop(new File(['denied'], 'denied.txt'))
    File.prototype.arrayBuffer = original
    const canvas = document.createElement('canvas')
    const png = await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!)))
    await drop(new File([png], 'cat.png', { type: 'image/png' }))
  })
  await expect.poll(() => drops.length).toBe(6)
  expect(drops).toEqual(expect.arrayContaining([
    { kind: 'plain', text: '只预览' },
    { kind: 'file', file: { kind: 'text', name: 'note.md', data: '# hello' } },
    { kind: 'file', file: { kind: 'image', name: 'cat.png', data: expect.stringMatching(/^data:image\/png;base64,/) } },
    ...['unsupported', 'limit', 'read'].map(reason => ({ kind: 'error', reason })),
  ]))
})

async function assistant(page: Page) {
  const calls: string[] = []
  await page.exposeFunction('petCall', (name: string) => calls.push(name))
  await page.addInitScript(() => {
    localStorage.setItem('aye.settings.desktopPet', 'true')
    const callbacks: unknown[] = []
    Object.assign(window, {
      isTauri: true,
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: (fn: unknown) => callbacks.push(fn) - 1,
        invoke: async (name: string, args: { event?: string; handler: number; labels: { actions: string[] } }) => {
          if (name === 'plugin:event|listen' && args.event === 'pet-action') {
            Reflect.set(window, 'petListener', callbacks[args.handler])
            return 1
          }
          if (name === 'configure_pet') Reflect.set(window, 'petMenu', args.labels.actions)
          if (name === 'open_agent_provider') {
            const provider = { id: 'service', revision: 1, credentialId: 'key', name: '测试站', baseUrl: 'https://models.example/v1', model: 'test', alias: 'test' }
            return { editId: 'guest', provider, services: [{ ...provider, version: 1, enabled: true, keys: [{ id: 'key', alias: 'test', enabled: true }] }] }
          }
          if (name === 'list_agent_chats' || name === 'preview_agent_chats') return []
          if (name === 'list_agent_projects') return { projects: [], services: [] }
          if (name.includes('send') || name === 'test_agent_provider') await Reflect.get(window, 'petCall')(name)
          return false
        },
      },
    })
  })
  await page.goto('/')
  await page.waitForFunction(() => Reflect.has(window, 'petListener'))
  const send = (payload: PetAction) => page.evaluate(payload => Reflect.get(window, 'petListener')({ payload }), payload)
  return { send, calls }
}

test('six shortcuts open the existing tools with keyboard focus and a one-time alarm', async ({ page }) => {
  await page.setViewportSize(compactViewport)
  const { send } = await assistant(page)
  expect(await page.evaluate(() => Reflect.get(window, 'petMenu'))).toEqual(['快速记笔记', '添加待办', '本地搜索', 'Agent 对话', '临时提醒', '桌宠设置'])
  await send('settings')
  const toggle = page.getByRole('switch', { name: '桌面黑猫' })
  await expect(toggle).toBeFocused()
  await send('note')
  await expect(page.getByRole('textbox', { name: 'Markdown 正文' })).toBeFocused()
  await page.keyboard.insertText('还在编辑')
  await send({ kind: 'plain', text: '另一个请求' })
  await expect(page.getByRole('textbox', { name: 'Markdown 正文' })).toHaveValue('还在编辑')
  await page.keyboard.press('Escape')
  await expect(toggle).toBeFocused()
  await send('search')
  await expect(page.getByPlaceholder('搜索本机的待办、笔记标题和书签…')).toBeFocused()
  await send('todo')
  const task = page.getByRole('textbox', { name: '今天的任务标题' })
  await expect(task).toBeFocused()
  await task.fill('原草稿')
  await page.keyboard.press('Escape')
  await send({ kind: 'plain', text: '新增待办' })
  await page.getByRole('dialog').getByRole('button', { name: '添加待办' }).click()
  await expect(task).toHaveValue('新增待办')
  await page.keyboard.press('Escape')
  await send('todo')
  await expect(task).toHaveValue('原草稿')
  await page.keyboard.press('Escape')
  await send('reminder')
  await expect(page.getByRole('radio', { name: '仅一次' })).toBeChecked()
  await page.keyboard.press('Escape')
  await send('chat')
  await expect(page.locator('.agent-chat textarea')).toBeEditable()
})

test('preview cancels without navigation and only saves a note on confirmation', async ({ page }, info) => {
  await page.setViewportSize(minimumViewport)
  await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'carbon'))
  const { send } = await assistant(page)
  await send('search')
  const search = page.getByPlaceholder('搜索本机的待办、笔记标题和书签…')
  await expect(search).toBeFocused()
  const file = { kind: 'text', name: '周会.md', data: '# 会议记录\n<em>纯文本预览</em>' } as const
  await send({ kind: 'file', file })
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('pre')).toContainText('<em>纯文本预览</em>')
  await expect(dialog.locator('em')).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('preview-dark.png') })
  await page.keyboard.press('Escape')
  await expect(search).toBeFocused()
  await search.fill('周会.md')
  await expect(page.getByRole('option').filter({ hasText: file.name })).toHaveCount(0)
  await send({ kind: 'file', file })
  await dialog.getByRole('button', { name: '快速记笔记' }).click()
  await expect(dialog.getByRole('textbox', { name: 'Markdown 正文' })).toHaveValue(file.data)
  await dialog.getByRole('button', { name: '保存' }).click()
  await expect(dialog).toHaveCount(0)
  await send('search')
  await expect(search).toBeFocused()
  await search.fill('周会.md')
  await expect(page.getByRole('option').filter({ hasText: file.name })).toHaveCount(1)
})

test('Agent receives only confirmed drafts and never sends on drop', async ({ page }, info) => {
  const { send, calls } = await assistant(page)
  const dialog = page.getByRole('dialog')
  await send({ kind: 'error', reason: 'read' })
  await expect(dialog.getByRole('alert')).toContainText('读取权限')
  await page.keyboard.press('Escape')
  await send('chat')
  const editor = page.locator('.agent-chat textarea')
  await editor.fill('原草稿')
  await send({ kind: 'plain', text: '补充一段' })
  await expect(editor).toHaveValue('原草稿')
  await page.screenshot({ path: info.outputPath('preview-light.png') })
  await dialog.getByRole('button', { name: '放入 Agent 草稿' }).click()
  await expect(editor).toHaveValue('原草稿\n补充一段')
  const data = await page.evaluate(() => document.createElement('canvas').toDataURL())
  await send({ kind: 'file', file: { name: '截图.png', kind: 'image', data } })
  await expect(dialog.getByRole('img', { name: '截图.png' })).toBeVisible()
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: {
    write: async () => { throw new DOMException('Denied', 'NotAllowedError') },
  } }))
  await dialog.getByRole('button', { name: '复制图片' }).click()
  await expect(dialog.getByRole('alert')).toContainText('剪贴板权限')
  await dialog.getByRole('button', { name: '放入 Agent 草稿' }).click()
  await expect(page.locator('.agent-chat .file')).toContainText('截图.png')
  await expect(editor).toHaveValue('原草稿\n补充一段')
  expect(calls).toEqual([])
})

test('copying a preview requires an explicit click and only writes a PNG', async ({ page }) => {
  const { send, calls } = await assistant(page)
  const data = await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      write: async (items: ClipboardItem[]) => Reflect.get(window, 'petCall')(items[0].types.join(',')),
    } })
    return document.createElement('canvas').toDataURL('image/jpeg')
  })
  await send({ kind: 'file', file: { name: 'cat.jpg', kind: 'image', data } })
  await expect(page.getByRole('img', { name: 'cat.jpg' })).toBeVisible()
  expect(calls).toEqual([])
  await page.getByRole('button', { name: '复制图片' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(calls).toEqual(['image/png'])
})
