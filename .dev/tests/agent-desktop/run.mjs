import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve, join, dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { chromium, expect } from '@playwright/test'

const output = resolve('.dev/output/agent-desktop')
const binary = join(output, 'aye-acceptance.exe')
const candidate = process.env.AYE_P0_EXE
assert(
    process.platform === 'win32' && candidate && existsSync(binary),
    'Build the Windows acceptance executable and set AYE_P0_EXE.',
)
await mkdir(output, { recursive: true })
const run = randomUUID()
const root = join(process.env.LOCALAPPDATA, 'com.zhijian.workbench.acceptance.' + run.replaceAll('-', ''))
assert(!existsSync(root))
const engineRoot = join(root, 'engines', 'opencode')
const enginePath = join(engineRoot, '2.6.7', 'opencode.exe')
const project = join(root, 'fixture-project')
const readme = join(project, 'README.md')
const nativeFile = join(project, 'native.txt')
const commandLog = join(project, 'command.log')
const workerStarted = join(project, 'worker-started.txt')
const workerFinished = join(project, 'worker-finished.txt')
const original = '# Acceptance project\n\nFixture value: ORIGINAL\n'
const updated = original.replace('ORIGINAL', 'APPROVED')
const todo = 'Desktop approval fixture task'

const portOf = (server) =>
    new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', () => resolve(server.address().port))
    })
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const calls = []
let scenario = ''
let step = 0
let modelError

function tool(name, args) {
    return { name, args }
}

function modelReply(body) {
    const input = JSON.stringify(body.input)
    const tools = body.tools?.map((item) => item.name).sort() ?? []
    const current = step++
    assert.equal(body.model, 'aye-acceptance')
    assert.equal(body.store, false)
    assert.equal(body.stream, true)
    assert(input.includes(scenario))
    if (scenario === 'DESKTOP-CANDIDATE') {
        assert.equal(current, 0)
        assert.deepEqual(tools, [])
        return '桌面对话成功'
    }
    if (scenario === 'DESKTOP-WORKBENCH' || scenario === 'DESKTOP-REFUSAL') {
        assert(tools.includes('aye_create_tasks'))
        assert(!tools.includes('shell'))
        const title = scenario === 'DESKTOP-WORKBENCH' ? todo : 'Desktop refusal fixture task'
        if (current === 0) return tool('aye_create_tasks', { tasks: [{ title, projectId: null, dueDate: null }] })
        assert.equal(current, 1)
        assert(input.includes(title))
        const result = body.input.find((item) => item.type === 'function_call_output')
        assert(result)
        assert.match(result.output, scenario === 'DESKTOP-WORKBENCH' ? /saved/ : /cancelled/)
        return scenario === 'DESKTOP-WORKBENCH' ? '桌面待办已批准' : '桌面待办已取消'
    }
    if (scenario === 'DESKTOP-RESTRICTED') {
        assert.deepEqual(tools, ['aye_changes', 'aye_find', 'aye_propose', 'aye_read', 'aye_search'])
        if (current === 0) return tool('aye_read', { path: 'README.md', start: 1, end: 3 })
        if (current === 1) {
            assert(input.includes('Fixture value: ORIGINAL'))
            return tool('aye_propose', {
                edits: [{ path: 'README.md', before: 'Fixture value: ORIGINAL', after: 'Fixture value: APPROVED' }],
            })
        }
        assert.equal(current, 2)
        assert(input.includes('proposed'))
        return '受限工程已提交修改'
    }
    if (scenario === 'DESKTOP-NATIVE') {
        assert.deepEqual(tools, ['read', 'shell', 'write'])
        if (current === 0) return tool('read', { path: readme })
        if (current === 1) {
            assert(input.includes('Fixture value: APPROVED'))
            return tool('write', { path: nativeFile, content: 'native fixture written' })
        }
        if (current === 2) {
            return tool('shell', { command: 'node check.cjs', workdir: project, timeout: 6000 })
        }
        assert.equal(current, 3)
        assert(input.includes('FIXTURE_TEST_PASSED'))
        return '完全访问工程已写入文件并通过测试'
    }
    if (scenario === 'DESKTOP-PROJECT-RESUME') {
        assert.equal(current, 0)
        assert(input.includes('完全访问工程已写入文件并通过测试'))
        return '桌面重启后工程续聊成功'
    }
    if (scenario === 'DESKTOP-PROJECT-CANCEL') {
        assert.equal(current, 0)
        return tool('shell', { command: 'node worker.cjs', workdir: project, timeout: 12000 })
    }
    if (scenario === 'DESKTOP-CHAT-RESUME') {
        assert.equal(current, 0)
        assert.deepEqual(tools, [])
        assert(input.includes('DESKTOP-CANDIDATE') && input.includes('桌面对话成功'))
        return '桌面对话续聊成功'
    }
    throw new Error('Unexpected model request')
}

function events(reply, id) {
    const respond = (type, data) => 'event: ' + type + '\ndata: ' + JSON.stringify({ type, ...data }) + '\n\n'
    const response = { id: 'resp_' + id, created_at: 1, model: 'aye-acceptance', output: [] }
    const text = typeof reply === 'string'
    const item = text
        ? { id: 'msg_' + id, type: 'message', role: 'assistant', content: [], status: 'in_progress' }
        : {
              id: 'fc_' + id,
              type: 'function_call',
              call_id: 'call_' + id,
              name: reply.name,
              arguments: '',
              status: 'in_progress',
          }
    const at = { output_index: 0, item_id: item.id }
    let wire = respond('response.created', { response })
    wire += respond('response.output_item.added', { output_index: 0, item })
    if (text) {
        item.content = [{ type: 'output_text', text: reply, annotations: [] }]
        wire += respond('response.output_text.delta', { ...at, content_index: 0, delta: reply })
    } else {
        item.arguments = JSON.stringify(reply.args)
        wire += respond('response.function_call_arguments.delta', { ...at, delta: item.arguments })
        wire += respond('response.function_call_arguments.done', { ...at, arguments: item.arguments })
    }
    item.status = 'completed'
    wire += respond('response.output_item.done', { output_index: 0, item })
    wire += respond('response.completed', {
        response: {
            ...response,
            status: 'completed',
            output: [item],
            usage: { input_tokens: 10, output_tokens: 4, total_tokens: 14 },
        },
    })
    return wire
}

const model = createServer(async (request, response) => {
    try {
        assert.equal(request.method, 'POST')
        assert.equal(request.url, '/v1/responses')
        assert.equal(request.headers.authorization, 'Bearer desktop-fixture-key')
        const chunks = []
        for await (const chunk of request) chunks.push(chunk)
        const body = JSON.parse(Buffer.concat(chunks).toString())
        calls.push(scenario)
        const reply = modelReply(body)
        response.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'close' })
        response.end(events(reply, calls.length))
    } catch (error) {
        modelError = error
        console.error(error)
        response.writeHead(422).end()
    }
})

const modelPort = await portOf(model)
let child
let browser
let page

async function open() {
    const debugProbe = createServer()
    const debugPort = await portOf(debugProbe)
    await new Promise((resolve) => debugProbe.close(resolve))
    child = spawn(binary, [], {
        cwd: output,
        env: {
            ...process.env,
            AYE_DESKTOP_RUN: run,
            AYE_DESKTOP_ENGINE: 'managed',
            AYE_DESKTOP_MODEL_PORT: String(modelPort),
            WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
                '--remote-debugging-address=127.0.0.1 --remote-debugging-port=' + debugPort,
        },
        stdio: 'inherit',
    })
    const url = 'http://127.0.0.1:' + debugPort
    for (let attempt = 0; attempt < 100; attempt++) {
        assert.equal(child.exitCode, null, 'Acceptance application exited during startup')
        if (
            await fetch(url + '/json/version').then(
                (r) => r.ok,
                () => false,
            )
        )
            break
        await delay(200)
    }
    browser = await chromium.connectOverCDP(url, { timeout: 10000 })
    for (let attempt = 0; attempt < 50 && !page; attempt++) {
        const contexts = browser.contexts()
        page = contexts.flatMap((context) => context.pages()).find((item) => item.url().includes('tauri.localhost'))
        if (!page) await delay(200)
    }
    if (!page) {
        const targets = await fetch(url + '/json/list').then((r) => r.json())
        throw new Error(
            'No embedded app page: ' + JSON.stringify(targets.map(({ url, type, title }) => ({ url, type, title }))),
        )
    }
    await page.getByRole('button', { name: 'Agent', exact: true }).first().click({ timeout: 15000 })
    await expect(sidebar()).toBeVisible()
}

async function close() {
    if (!child) return
    if (page && !page.isClosed()) {
        // The window uses the same close button as the production shell.
        const button = page.getByRole('button', { name: '关闭窗口', exact: true }).first()
        if (await button.count()) await button.click({ timeout: 3000 }).catch(() => {})
    }
    if (browser) await browser.close().catch(() => {})
    if (child.exitCode === null && child.signalCode === null) {
        await Promise.race([new Promise((resolve) => child.once('exit', resolve)), delay(2000)])
    }
    if (child.exitCode === null && child.signalCode === null) {
        const done = new Promise((resolve) => child.once('exit', resolve))
        child.kill()
        await done
    }
    child = browser = page = undefined
}

const sidebar = () => page.getByRole('navigation', { name: 'Agent 二级导航' })
const review = () => page.locator('.tool-review').last()
const answer = () => page.locator('.agent-chat .answer').last()

async function runtime() {
    await sidebar().getByRole('button', { name: 'Agent 设置', exact: true }).click()
    return page.locator('.agent-engine')
}
function savedTasks() {
    const db = new DatabaseSync(join(root, 'workspace.sqlite3'), { readOnly: true })
    try {
        return db
            .prepare("SELECT json_extract(data, '$.title') AS title FROM tasks")
            .all()
            .map(({ title }) => title)
    } finally {
        db.close()
    }
}

function savedProject(tag) {
    const db = new DatabaseSync(join(root, 'agent.sqlite3'), { readOnly: true })
    try {
        const row = db
            .prepare("SELECT view, private FROM agent_project_work WHERE json_extract(view, '$.objective') LIKE ?")
            .get(tag + ' %')
        return row && { view: JSON.parse(row.view), session: JSON.parse(row.private) }
    } finally {
        db.close()
    }
}

function begin(tag) {
    assert.ifError(modelError)
    scenario = tag
    step = 0
}
async function checkCalls(count) {
    await delay(300)
    assert.ifError(modelError)
    assert.equal(step, count)
    console.log(scenario + ' passed with ' + step + ' provider request(s)')
}

async function mode(name) {
    const modes = page.getByRole('radiogroup', { name: '工作模式' })
    const value = name === '对话' ? '对话' : 'Agent'
    if (!(await modes.getByRole('radio', { name: value, exact: true }).isChecked())) {
        await modes.getByText(value, { exact: true }).click()
    }
    if (name !== '对话') {
        const section = sidebar().getByRole('button', { name, exact: true })
        if (!(await section.locator('..').locator('[data-current]').count())) await section.click()
    }
}
async function sendChat(text) {
    const input = page.locator('.agent-chat textarea')
    await input.fill(text)
    await page.locator('.agent-chat').getByRole('button', { name: '发送', exact: true }).click()
}

try {
    console.log('Acceptance data:', root)
    await mkdir(project, { recursive: true })
    await writeFile(
        join(project, 'check.cjs'),
        "const fs = require('node:fs')\n" +
            "if (fs.readFileSync('native.txt', 'utf8') !== 'native fixture written') process.exit(1)\n" +
            "fs.appendFileSync('command.log', 'ran\\n')\n" +
            "console.log('FIXTURE_TEST_PASSED')\n",
    )
    await writeFile(
        join(project, 'worker.cjs'),
        "const fs = require('node:fs')\n" +
            "fs.writeFileSync('worker-started.txt', 'started')\n" +
            "setTimeout(() => fs.writeFileSync('worker-finished.txt', 'finished'), 5500)\n",
    )
    const old = join(engineRoot, '1.19.6')
    await mkdir(old, { recursive: true })
    await writeFile(join(old, 'opencode.exe'), 'old engine placeholder')
    await writeFile(join(engineRoot, 'active'), '1.19.6')
    await open()
    const panel = await runtime()
    await expect(panel.getByRole('button', { name: '下载安装', exact: true })).toBeVisible()
    await expect(panel).not.toContainText('1.19.6')
    await page.screenshot({ path: join(output, 'runtime-missing.png') })
    // Use the real managed path. Offline package import is covered by the native preflight.
    await mkdir(dirname(enginePath), { recursive: true })
    await copyFile(candidate, enginePath)
    await panel.getByRole('button', { name: '重新检测', exact: true }).click()
    await expect(panel).toContainText('引擎可用', { timeout: 30000 })
    await page.screenshot({ path: join(output, 'runtime-ready.png') })
    await mode('对话')
    begin('DESKTOP-CANDIDATE')
    await sendChat(scenario + ' 输出一段普通回复')
    await expect(answer()).toHaveText('桌面对话成功', { timeout: 30000 })
    await checkCalls(1)

    await mode('工作台')
    begin('DESKTOP-WORKBENCH')
    await sendChat(scenario + ' 新增一个待办')
    await expect(review().getByRole('textbox', { name: '标题' })).toHaveValue(todo, { timeout: 30000 })
    assert.equal(step, 1)
    assert.deepEqual(savedTasks(), [])
    await review().getByRole('button', { name: '确认', exact: true }).click()
    await expect(review()).toContainText('已保存到本机')
    await expect(answer()).toHaveText('桌面待办已批准', { timeout: 30000 })
    assert.deepEqual(savedTasks(), [todo])
    await checkCalls(2)
    await review().getByRole('button', { name: '打开', exact: true }).click()
    await expect(page.getByRole('textbox', { name: '任务标题' })).toHaveValue(todo)
    await page.getByRole('button', { name: '关闭弹窗', exact: true }).click()
    await page.getByRole('button', { name: 'Agent', exact: true }).first().click()
    await mode('工作台')
    begin('DESKTOP-REFUSAL')
    await sendChat(scenario + ' 新增一个待办')
    await expect(review().getByRole('textbox', { name: '标题' })).toHaveValue('Desktop refusal fixture task', {
        timeout: 30000,
    })
    await review().getByRole('button', { name: '取消', exact: true }).click()
    await expect(review()).toContainText('已取消')
    await expect(answer()).toHaveText('桌面待办已取消', { timeout: 30000 })
    assert.deepEqual(savedTasks(), [todo])
    await checkCalls(2)

    await mode('工程开发')
    let work = page.locator('.project-work')
    if (!(await work.getByLabel('任务说明').count())) {
        await sidebar().getByRole('button', { name: '新增工程任务 · fixture-project' }).click()
    }
    begin('DESKTOP-RESTRICTED')
    await work.getByRole('button', { name: '完全访问', exact: true }).click()
    await page.getByRole('menuitemradio', { name: /^请求批准/ }).click()
    await work.getByLabel('任务说明').fill(scenario + ' 修改 README')
    await work.getByRole('button', { name: '生成修改计划', exact: true }).click()
    await expect(work.getByRole('button', { name: '允许写入一次', exact: true })).toBeVisible({ timeout: 30000 })
    assert.equal(await readFile(readme, 'utf8'), original)
    await work.getByRole('button', { name: '允许写入一次', exact: true }).click()
    const verifyWrite = work.getByRole('button', { name: '允许运行一次验证', exact: true })
    await expect(verifyWrite).toBeVisible()
    assert.equal(await readFile(readme, 'utf8'), updated)
    await verifyWrite.click()
    await expect(work.getByText('写入核对通过', { exact: true })).toBeVisible()
    await checkCalls(3)

    await sidebar().getByRole('button', { name: '新增工程任务 · fixture-project' }).click()
    begin('DESKTOP-NATIVE')
    const permission = work.getByRole('button', { name: '请求批准', exact: true })
    if (await permission.count()) {
        await permission.click()
        await page.getByRole('menuitemradio', { name: /^完全访问/ }).click()
    }
    await work.getByLabel('任务说明').fill(scenario + ' 读取 README 并写入测试文件')
    await work.getByRole('button', { name: '开始开发', exact: true }).click()
    await expect(work.getByText('完全访问工程已写入文件并通过测试', { exact: true }).first()).toBeVisible({
        timeout: 45000,
    })
    assert.equal(await readFile(nativeFile, 'utf8'), 'native fixture written')
    assert.equal(await readFile(commandLog, 'utf8'), 'ran\n')
    await expect.poll(() => savedProject('DESKTOP-NATIVE')?.view.status).toBe('completed')
    const firstProject = savedProject('DESKTOP-NATIVE')
    assert.equal(firstProject.session.native_version, 'server/2.6.7')
    assert(firstProject.session.native_thread.startsWith('ses_'))
    assert(firstProject.view.nativeItems.some((item) => item.kind === 'commandExecution' && item.exitCode === 0))
    await checkCalls(4)

    await close()
    await open()
    await mode('工程开发')
    work = page.locator('.project-work')
    await sidebar()
        .getByRole('button', { name: /DESKTOP-NATIVE/ })
        .first()
        .click()
    begin('DESKTOP-PROJECT-RESUME')
    await work.getByLabel('任务说明').fill(scenario + ' 回顾上一轮的测试结果')
    await work.getByRole('button', { name: '开始开发', exact: true }).click()
    await expect(work.getByText('桌面重启后工程续聊成功', { exact: true }).first()).toBeVisible({ timeout: 45000 })
    await expect.poll(() => savedProject(scenario)?.view.status).toBe('completed')
    const resumed = savedProject(scenario)
    assert.equal(resumed.session.native_thread, firstProject.session.native_thread)
    assert.equal(resumed.session.native_home, firstProject.session.native_home)
    assert.equal(await readFile(commandLog, 'utf8'), 'ran\n')
    await checkCalls(1)

    await sidebar().getByRole('button', { name: '新增工程任务 · fixture-project' }).click()
    begin('DESKTOP-PROJECT-CANCEL')
    await work.getByLabel('任务说明').fill(scenario + ' 启动长时间运行的测试')
    await work.getByRole('button', { name: '开始开发', exact: true }).click()
    await expect.poll(() => existsSync(workerStarted), { timeout: 30000 }).toBe(true)
    await work.getByRole('button', { name: '取消任务', exact: true }).click()
    await expect.poll(() => savedProject(scenario)?.view.status).toBe('cancelled')
    await delay(5700)
    assert(!existsSync(workerFinished))
    await checkCalls(1)

    await mode('对话')
    await sidebar()
        .getByRole('button', { name: /DESKTOP-CANDIDATE/ })
        .first()
        .click()
    await expect(answer()).toHaveText('桌面对话成功')
    begin('DESKTOP-CHAT-RESUME')
    await sendChat(scenario + ' 继续原会话')
    await expect(answer()).toHaveText('桌面对话续聊成功', { timeout: 30000 })
    await checkCalls(1)
    assert.equal(await readFile(readme, 'utf8'), updated)
    assert.equal(await readFile(nativeFile, 'utf8'), 'native fixture written')
    await mode('工作台')
    await sidebar()
        .getByRole('button', { name: /DESKTOP-WORKBENCH/ })
        .first()
        .click()
    await expect(page.locator('.agent-chat')).toContainText('桌面待办已批准')
    assert.deepEqual(savedTasks(), [todo])
    assert.equal(calls.length, 15)
    console.log('Windows WebView acceptance passed.')
} catch (error) {
    if (page && !page.isClosed()) {
        await page.screenshot({ path: join(output, 'failure.png'), timeout: 5000 }).catch(() => {})
        console.error(
            (
                await page
                    .locator('body')
                    .innerText()
                    .catch(() => '')
            ).slice(-3000),
        )
    }
    throw error
} finally {
    await close()
    model.closeAllConnections()
    model.close()
}
