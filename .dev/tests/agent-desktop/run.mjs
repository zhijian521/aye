import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve, join, dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { chromium, expect } from '@playwright/test'
import { accountFixture, fixturePassword } from './account-fixture.mjs'
import {
    assertTeamSample,
    heldLead,
    parallelPerson,
    prepareTeamSample,
    samplePath,
    teamReply,
    worktreeNotes,
} from './team-fixture.mjs'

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
let expectedRequests = 0
let modelError
const parallelWaiting = new Map()
let parallelDisconnects = 0
let dropModelConnection

function tool(name, args) {
    return { name, args }
}

function modelReply(body) {
    const input = JSON.stringify(body.input)
    const tools = body.tools?.map((item) => item.name).sort() ?? []
    const current = step++
    const team = scenario.startsWith('DESKTOP-TEAM-')
    const isLead = team && (heldLead(scenario) || current < 2)
    assert.equal(body.model, isLead ? 'aye-acceptance-lead' : 'aye-acceptance')
    assert.equal(body.store, false)
    assert.equal(body.stream, true)
    if (team)
        return teamReply({
            scenario,
            current,
            input,
            tools,
            tool,
            results: body.input.filter((item) => item.type === 'function_call_output'),
        })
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

function events(reply, id, model) {
    const respond = (type, data) => 'event: ' + type + '\ndata: ' + JSON.stringify({ type, ...data }) + '\n\n'
    const response = {
        id: 'resp_' + id,
        created_at: 1,
        model,
        output: [],
    }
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
        const input = JSON.stringify(body.input)
        const role = parallelPerson(scenario, input)
        const backgroundResult = scenario === 'DESKTOP-TEAM-WORKTREES' && step === 11
        response.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'close' })
        if (backgroundResult || (role && !body.input.some((item) => item.type === 'function_call_output'))) {
            const key = backgroundResult ? 'background-result' : role
            assert(!parallelWaiting.has(key))
            parallelWaiting.set(key, { response, wire: events(reply, calls.length, body.model) })
            response.flushHeaders()
            response.on('close', () => {
                parallelWaiting.delete(key)
                if (!response.writableEnded) parallelDisconnects++
            })
        } else if (reply === undefined) {
            response.flushHeaders()
            response.on('close', () => (teamDisconnected = true))
            if (scenario === 'DESKTOP-TEAM-NETWORK-DROP') {
                response.write(': fixture stream started\n\n')
                dropModelConnection = () => response.destroy()
            }
        } else response.end(events(reply, calls.length, body.model))
    } catch (error) {
        modelError = error
        console.error(error)
        response.writeHead(422).end()
    }
})

const modelPort = await portOf(model)
const firstAccount = accountFixture()
const secondAccount = accountFixture()
const accountPort = await portOf(firstAccount.server)
const secondAccountPort = await portOf(secondAccount.server)
const firstOrigin = 'http://127.0.0.1:' + accountPort
const secondOrigin = 'http://127.0.0.1:' + secondAccountPort
let child
let browser
let page
let teamDisconnected = false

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
            AYE_DESKTOP_ACCOUNT_PORT: String(accountPort),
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
const invoke = (command, args) =>
    page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), { command, args })

async function runtime() {
    await sidebar().getByRole('button', { name: 'Agent 设置', exact: true }).click()
    return page.locator('.agent-engine')
}
function savedTasks() {
    const db = new DatabaseSync(join(root, 'workspace.sqlite3'), { readOnly: true, timeout: 2000 })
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
    const db = new DatabaseSync(join(root, 'agent.sqlite3'), { readOnly: true, timeout: 2000 })
    try {
        const row = db
            .prepare(
                "SELECT owner, view, private FROM agent_project_work WHERE json_extract(view, '$.objective') LIKE ?",
            )
            .get(tag + ' %')
        return row && { owner: row.owner, view: JSON.parse(row.view), session: JSON.parse(row.private) }
    } finally {
        db.close()
    }
}

function savedTeamResult(id) {
    const db = new DatabaseSync(join(root, 'agent.sqlite3'), { readOnly: true, timeout: 2000 })
    try {
        return db.prepare('SELECT unread, notified FROM agent_team_results WHERE id=?').get(id)
    } finally {
        db.close()
    }
}

function mainWindowState() {
    // Read the Win32 state for the main window of this isolated host.
    const probe = spawnSync(
        'powershell.exe',
        [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `Add-Type -Namespace AyeAcceptance -Name Window -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
public static extern System.IntPtr FindWindowEx(System.IntPtr parent, System.IntPtr after, string type, string title);
[System.Runtime.InteropServices.DllImport("user32")]
public static extern uint GetWindowThreadProcessId(System.IntPtr window, out uint process);
[System.Runtime.InteropServices.DllImport("user32")]
public static extern bool IsWindowVisible(System.IntPtr window);
[System.Runtime.InteropServices.DllImport("user32")]
public static extern bool IsIconic(System.IntPtr window);
'@
$window = [IntPtr]::Zero
while ($true) {
    $window = [AyeAcceptance.Window]::FindWindowEx([IntPtr]::Zero, $window, [NullString]::Value, 'Aye · OpenCode acceptance')
    if ($window -eq [IntPtr]::Zero) { 'missing'; break }
    $owner = [uint32]0
    $null = [AyeAcceptance.Window]::GetWindowThreadProcessId($window, [ref]$owner)
    if ($owner -ne [uint32]$env:AYE_TEST_PARENT) { continue }
    if (-not [AyeAcceptance.Window]::IsWindowVisible($window)) { 'hidden'; break }
    if ([AyeAcceptance.Window]::IsIconic($window)) { 'minimized'; break }
    'visible'
    break
}`,
        ],
        { env: { ...process.env, AYE_TEST_PARENT: String(child.pid) }, encoding: 'utf8', timeout: 10000 },
    )
    assert.ifError(probe.error)
    assert.equal(probe.status, 0, probe.stderr)
    return probe.stdout.trim()
}

function engineProcessIds() {
    const probe = spawnSync(
        'powershell.exe',
        [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            'Get-CimInstance Win32_Process -Filter "Name=\'opencode.exe\'" -ErrorAction Stop | ' +
                'Where-Object { $_.ExecutablePath -eq $env:AYE_TEST_ENGINE } | Select-Object -ExpandProperty ProcessId',
        ],
        { env: { ...process.env, AYE_TEST_ENGINE: enginePath }, encoding: 'utf8', timeout: 10000 },
    )
    assert.ifError(probe.error)
    assert.equal(probe.status, 0, probe.stderr)
    const output = probe.stdout.trim()
    if (!output) return []
    return output.split(/\s+/).map((id) => {
        assert.match(id, /^[1-9]\d*$/)
        return Number(id)
    })
}

function engineProcesses() {
    return engineProcessIds().length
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
    expectedRequests += count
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
    await prepareTeamSample(project)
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

    async function createTeam() {
        await runtime()
        const teams = page.getByRole('region', { name: '团队', exact: true })
        await teams.getByRole('button', { name: '新建团队', exact: true }).click()
        const editor = page.getByRole('dialog', { name: '新建团队', exact: true })
        await editor.getByLabel('团队名称').fill('桌面验收团队')
        await editor.getByLabel('成员名称').fill('桌面负责人')
        await editor.getByLabel('模型', { exact: true }).selectOption('aye-acceptance-lead')
        await editor.getByLabel('工作指令（可选）').fill('DESKTOP_LEAD_CONTEXT')
        await editor.getByRole('button', { name: '添加成员' }).click()
        await editor.getByLabel('成员名称').fill('桌面开发成员')
        await editor.getByLabel('工作指令（可选）').fill('DESKTOP_MEMBER_PRIVATE')
        await editor.getByRole('button', { name: '添加成员' }).click()
        await editor.getByLabel('成员名称').fill('桌面审查成员')
        await editor.getByLabel('职责', { exact: true }).selectOption('reviewer')
        await editor.getByRole('button', { name: '添加成员' }).click()
        await editor.getByLabel('成员名称').fill('桌面测试成员')
        await editor.getByLabel('职责', { exact: true }).selectOption('tester')
        await editor.getByRole('button', { name: '添加成员' }).click()
        await editor.getByLabel('成员名称').fill('桌面文档成员')
        await editor.getByRole('button', { name: '保存', exact: true }).click()
        await expect(teams.getByRole('button', { name: /桌面验收团队/ })).toBeVisible()
        await mode('工程开发')
    }
    await createTeam()
    const openTeamTask = async (tag) => {
        await sidebar().getByRole('button', { name: '新增工程任务 · fixture-project' }).click()
        await work.getByRole('button', { name: '执行方式：单人' }).press('Enter')
        await page.getByRole('menuitemradio', { name: /^桌面验收团队/ }).press('Enter')
        begin(tag)
        await work.getByLabel('任务说明').fill(tag + ' 实现剩余次数，超额完成时返回 0，安排独立审查和测试，修复后汇报')
        await work.getByRole('button', { name: '启动团队', exact: true }).click()
        return work.getByRole('region', { name: '桌面验收团队', exact: true })
    }
    const completedTeam = await openTeamTask('DESKTOP-TEAM-EXECUTION')
    await expect(work.getByText('团队负责人已完成工程分析', { exact: true })).toBeVisible({ timeout: 30000 })
    const allowTeamEdit = () => work.getByRole('button', { name: '允许写入一次', exact: true })
    await expect(allowTeamEdit()).toBeVisible({ timeout: 30000 })
    await assertTeamSample(project, 'initial')
    await allowTeamEdit().press('Enter')
    await expect(completedTeam.getByText('第 2 次执行', { exact: true })).toBeVisible({ timeout: 30000 })
    await expect(allowTeamEdit()).toBeVisible({ timeout: 30000 })
    await assertTeamSample(project, 'subtraction')
    await allowTeamEdit().click()
    await expect(completedTeam.getByRole('status')).toHaveText('任务已结束', { timeout: 30000 })
    const report = completedTeam.getByRole('region', { name: '团队汇报' })
    await expect(report).toHaveCount(1)
    await expect(report).toContainText(samplePath)
    await expect(report).toContainText('退出码 0')
    await expect(report).not.toContainText('退出码 1')
    await completedTeam.getByText('团队步骤（3）').press('Enter')
    const attempts = completedTeam.locator('.handoff')
    await expect(attempts.getByText('超额完成时返回 0', { exact: true })).toBeVisible()
    await expect(attempts.getByText(/退出码 1/)).toBeVisible()
    await expect(attempts.getByText(/退出码 0/)).toBeVisible()
    await assertTeamSample(project, 'clamped')
    const teamReceipt = savedProject(scenario).view
    assert.equal(teamReceipt.model, 'aye-acceptance-lead')
    assert.equal(teamReceipt.choice.model, teamReceipt.model)
    assert.equal(teamReceipt.access, 'read')
    assert.equal(teamReceipt.permission, 'ask')
    assert.equal(teamReceipt.status, 'completed')
    assert.equal(teamReceipt.teamPlan.steps[0].id, 'develop')
    assert.equal(teamReceipt.teamPlan.steps[0].attempt, 2)
    assert.equal(teamReceipt.teamPlan.steps[2].receipts[0][1].check[1].exitCode, 1)
    assert.equal(teamReceipt.teamPlan.steps[2].receipts[1][1].check[1].exitCode, 0)
    assert.deepEqual(teamReceipt.teamPlan.report.written, [samplePath])
    assert.equal(teamReceipt.teamPlan.report.checks[0].attempt, 2)
    assert(!JSON.stringify(teamReceipt).includes('DESKTOP_LEAD_CONTEXT'))
    assert(!JSON.stringify(teamReceipt).includes('DESKTOP_MEMBER_PRIVATE'))
    await page.screenshot({ path: join(output, 'desktop-team.png') })
    await checkCalls(15)

    const deniedTeam = await openTeamTask('DESKTOP-TEAM-DENY')
    await expect(allowTeamEdit()).toBeVisible({ timeout: 30000 })
    await work.getByRole('button', { name: '拒绝', exact: true }).click()
    await expect(deniedTeam.getByRole('status')).toHaveText('已拒绝')
    await expect(deniedTeam.getByRole('region', { name: '团队汇报' })).toContainText('未确认有文件写入')
    assert.deepEqual(savedProject(scenario).view.teamPlan.report.written, [])
    await assertTeamSample(project, 'clamped')
    await checkCalls(5)

    await openTeamTask('DESKTOP-TEAM-RESTART')
    await expect(allowTeamEdit()).toBeVisible({ timeout: 30000 })
    assert.equal(savedProject(scenario).view.status, 'awaitingEdit')
    await close()
    await open()
    await mode('工程开发')
    work = page.locator('.project-work')
    await sidebar()
        .getByRole('button', { name: /^DESKTOP-TEAM-RESTART/ })
        .click()
    await expect(work.getByRole('region', { name: '团队汇报' })).toContainText('未确认有文件写入')
    await expect(allowTeamEdit()).toHaveCount(0)
    assert.equal(savedProject(scenario).view.status, 'interrupted')
    assert.equal(savedProject(scenario).view.failure, 'appExited')
    assert.deepEqual(savedProject(scenario).view.teamPlan.report.written, [])
    const resume = work.getByRole('button', { name: '准备续做', exact: true })
    await expect(resume).toHaveCount(0)
    await work.getByRole('button', { name: '重新核对文件', exact: true }).press('Enter')
    await expect(resume).toBeVisible()
    await resume.press('Enter')
    await expect(work.getByLabel('任务说明')).toHaveValue(/DESKTOP-TEAM-RESTART/)
    await expect(work.getByRole('button', { name: '执行方式：单人', exact: true })).toBeVisible()
    await assertTeamSample(project, 'clamped')
    await checkCalls(5)

    await sidebar()
        .getByRole('button', { name: /^DESKTOP-TEAM-EXECUTION/ })
        .click()
    await expect(work.getByRole('region', { name: '团队汇报' })).toHaveCount(1)
    await expect(work.getByRole('region', { name: '团队汇报' })).toContainText('退出码 0')
    assert.deepEqual(savedProject('DESKTOP-TEAM-EXECUTION').view, teamReceipt)
    assert.equal(step, 5)

    const cancelTeam = await openTeamTask('DESKTOP-TEAM-CANCEL')
    await expect.poll(() => step, { timeout: 30000 }).toBe(1)
    await cancelTeam.getByRole('button', { name: '取消任务', exact: true }).click()
    await expect(cancelTeam.getByText('已取消', { exact: true })).toBeVisible()
    const cancelledReport = cancelTeam.getByRole('region', { name: '团队汇报' })
    await expect(cancelledReport).toContainText('未确认有文件写入')
    await expect(cancelledReport).toContainText('未安排测试')
    await expect.poll(() => teamDisconnected).toBe(true)
    await expect.poll(engineProcesses).toBe(0)
    assert.equal(savedProject(scenario).view.status, 'cancelled')
    await checkCalls(1)

    teamDisconnected = false
    await openTeamTask('DESKTOP-TEAM-ENGINE-EXIT')
    await expect.poll(() => step, { timeout: 30000 }).toBe(1)
    // Reloading the UI can start a short-lived self-check with the same executable.
    const taskEngines = engineProcessIds()
    assert.equal(taskEngines.length, 1)
    await page.reload()
    await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: 'Agent', exact: true }).click()
    await mode('工程开发')
    await sidebar()
        .getByRole('button', { name: /^DESKTOP-TEAM-ENGINE-EXIT/ })
        .click()
    assert.equal(savedProject(scenario).view.status, 'planning')
    assert.equal(step, 1)
    await expect.poll(engineProcessIds, { timeout: 15000 }).toEqual(taskEngines)
    const stop = spawnSync(
        'powershell.exe',
        [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            '$engines = @(Get-CimInstance Win32_Process -Filter ("ParentProcessId=" + $env:AYE_TEST_PARENT) -ErrorAction Stop | ' +
                'Where-Object { $_.ExecutablePath -eq $env:AYE_TEST_ENGINE }); ' +
                'if ($engines.Count -ne 1 -or $engines[0].ProcessId -ne [uint32]$env:AYE_TEST_PID) { throw "Expected the original acceptance engine" }; ' +
                'Stop-Process -Id $engines[0].ProcessId -Force -ErrorAction Stop',
        ],
        {
            env: {
                ...process.env,
                AYE_TEST_PARENT: String(child.pid),
                AYE_TEST_ENGINE: enginePath,
                AYE_TEST_PID: String(taskEngines[0]),
            },
            encoding: 'utf8',
            timeout: 15000,
        },
    )
    assert.ifError(stop.error)
    assert.equal(stop.status, 0, stop.stderr)
    await expect.poll(() => savedProject(scenario)?.view.failure).toBe('engineExited')
    assert.equal(savedProject(scenario).view.status, 'interrupted')
    assert.equal(savedProject(scenario).view.approval, null)
    await expect.poll(() => teamDisconnected).toBe(true)
    await expect.poll(engineProcesses).toBe(0)
    await checkCalls(1)

    await openTeamTask('DESKTOP-TEAM-NETWORK-DROP')
    await expect.poll(() => !!dropModelConnection, { timeout: 30000 }).toBe(true)
    assert.equal(savedProject(scenario).view.status, 'planning')
    dropModelConnection()
    await expect.poll(() => savedProject(scenario)?.view.status, { timeout: 15000 }).toBe('interrupted')
    const disconnected = savedProject(scenario).view
    assert.equal(disconnected.failure, 'interrupted')
    assert.equal(disconnected.approval, null)
    assert.deepEqual(disconnected.teamPlan.report.written, [])
    await expect.poll(engineProcesses).toBe(0)
    await checkCalls(1)

    await openTeamTask('DESKTOP-TEAM-NETWORK-RECOVER')
    await expect(allowTeamEdit()).toBeVisible({ timeout: 30000 })
    await work.getByRole('button', { name: '拒绝', exact: true }).click()
    await expect.poll(() => savedProject(scenario)?.view.status).toBe('denied')
    await assertTeamSample(project, 'clamped')
    await checkCalls(5)

    const rail = page.getByRole('navigation', { name: '一级导航' })
    async function desktopPet(enabled) {
        await rail.getByRole('button', { name: '设置', exact: true }).click()
        const toggle = page.getByRole('switch', { name: '桌面宠物' })
        const compactSettings = rail.getByRole('button', { name: '通用', exact: true })
        if (await compactSettings.isVisible()) await compactSettings.click()
        await toggle.setChecked(enabled)
        await expect(toggle).toHaveAttribute('aria-disabled', 'false')
    }
    await desktopPet(true)
    const petPage = () =>
        browser
            .contexts()
            .flatMap((context) => context.pages())
            .find((item) => item.url().endsWith('/pet.html'))
    await expect.poll(() => !!petPage()).toBe(true)
    const pet = petPage()
    await rail.getByRole('button', { name: 'Agent', exact: true }).click()
    await mode('工程开发')
    // The app uses document focus to decide if a result was viewed.
    const windowSession = await page.context().newCDPSession(page)
    await windowSession.send('Emulation.setFocusEmulationEnabled', { enabled: false })
    async function restoreMainWindow() {
        await pet.getByRole('button', { name: 'Aye', exact: true }).press('Enter')
        await expect.poll(mainWindowState).toBe('visible')
    }
    async function expectBackgroundResult(workId) {
        // Simulate a WebView whose blur event has not reached the activity watcher yet.
        for (const action of ['notify', 'read'])
            assert.equal(await invoke('acknowledge_agent_team_result', { account: null, workId, action }), false)
        const result = savedTeamResult(workId)
        assert.equal(result.unread, 1)
        assert.equal(result.notified, 0)
    }
    await restoreMainWindow()
    for (const cancel of [false, true]) {
        const parallelTeam = await openTeamTask(cancel ? 'DESKTOP-TEAM-PARALLEL-CANCEL' : 'DESKTOP-TEAM-PARALLEL')
        // Neither member receives a model response until both have reached the provider.
        await expect.poll(() => [...parallelWaiting.keys()].sort(), { timeout: 30000 }).toEqual(['reviewer', 'tester'])
        const activeMembers = parallelTeam.locator(':scope > .member')
        await expect(activeMembers.nth(0)).toContainText('桌面审查成员')
        await expect(activeMembers.nth(1)).toContainText('桌面测试成员')
        assert.equal(savedProject(scenario).view.teamPlan.steps.filter(({ status }) => status === 'planning').length, 2)
        if (cancel) {
            await parallelTeam.getByRole('button', { name: '取消任务', exact: true }).press('Enter')
            await expect(parallelTeam.getByRole('status')).toHaveText('已取消')
            await expect.poll(() => parallelDisconnects).toBe(2)
        } else {
            await page.screenshot({ path: join(output, 'desktop-team-parallel.png') })
            await page.getByRole('button', { name: '最小化', exact: true }).click()
            await expect.poll(mainWindowState).toBe('minimized')
            for (const { response, wire } of parallelWaiting.values()) response.end(wire)
            await expect.poll(() => savedProject(scenario)?.view.status, { timeout: 45000 }).toBe('completed')
            const workId = savedProject(scenario).view.id
            await expectBackgroundResult(workId)
            await restoreMainWindow()
            await expect(parallelTeam.getByRole('status')).toHaveText('任务已结束', { timeout: 30000 })
            await expect(parallelTeam.getByRole('region', { name: '团队汇报' })).toContainText('退出码 0')
            await expect.poll(() => savedTeamResult(workId)?.unread).toBe(0)
        }
        await expect.poll(() => parallelWaiting.size).toBe(0)
        const { teamPlan } = savedProject(scenario).view
        assert.deepEqual(teamPlan.report.written, [])
        assert.equal(teamPlan.report.reviews.length, cancel ? 0 : 1)
        assert.equal(teamPlan.report.checks.length, cancel ? 0 : 1)
        await checkCalls(cancel ? 4 : 5)
    }

    await writeFile(join(project, worktreeNotes), 'verification pending\n')
    const git = (...args) => {
        const result = spawnSync('git', args, {
            cwd: project,
            encoding: 'utf8',
            env: { ...process.env, GIT_CONFIG_GLOBAL: 'NUL', GIT_CONFIG_NOSYSTEM: '1' },
        })
        assert.ifError(result.error)
        assert.equal(result.status, 0, result.stderr)
        return result.stdout
    }
    git('-c', 'core.autocrlf=false', 'add', '--all')
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Worktree fixture')
    const gitHead = git('rev-parse', 'HEAD')
    const index = await readFile(join(project, '.git', 'index'))
    const integration = await openTeamTask('DESKTOP-TEAM-WORKTREES')
    await expect.poll(() => [...parallelWaiting.keys()].sort(), { timeout: 45000 }).toEqual(['develop', 'notes'])
    await expect(integration.locator(':scope > .member')).toHaveCount(2)
    for (const { response, wire } of parallelWaiting.values()) response.end(wire)
    const apply = work.getByRole('button', { name: '批准写入原工程', exact: true })
    await expect(apply).toBeVisible({ timeout: 30000 })
    const pending = savedProject(scenario).view
    assert.equal(pending.edits.length, 2)
    assert.equal(pending.teamPlan.integrating, true)
    assert(pending.teamPlan.worktrees.every((path) => existsSync(join(path, '.git'))))
    assert.equal(await readFile(join(project, worktreeNotes), 'utf8'), 'verification pending\n')
    await assertTeamSample(project, 'clamped')
    const diff = work.getByRole('button', { name: '查看差异', exact: true })
    await diff.press('Enter')
    const preview = page.locator('.review')
    await expect(preview).toContainText('verification complete')
    await expect(preview).toContainText('Verify excess completion.')
    await page.screenshot({ path: join(output, 'desktop-team-worktree-integration.png') })
    await page.keyboard.press('Escape')
    await expect(diff).toBeFocused()
    await apply.press('Enter')
    const workbench = page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '工作台' })
    async function leaveEngineering() {
        await workbench.click()
        await page.getByRole('navigation', { name: '工作台二级导航' }).getByRole('button', { name: '首页' }).click()
        await expect(work).toBeHidden()
    }
    await expect.poll(() => parallelWaiting.has('background-result'), { timeout: 45000 }).toBe(true)
    await leaveEngineering()
    await page.getByRole('button', { name: '关闭窗口', exact: true }).click()
    await expect.poll(mainWindowState).toBe('hidden')
    assert.equal(child.exitCode, null)
    const heldResult = parallelWaiting.get('background-result')
    heldResult.response.end(heldResult.wire)
    await expect.poll(() => savedProject(scenario)?.view.status, { timeout: 45000 }).toBe('completed')
    await expectBackgroundResult(pending.id)
    await restoreMainWindow()
    const notices = page.locator('#workspace-alarm-stack .message-item:not([inert])')
    const backgroundNotice = notices.filter({ hasText: /^DESKTOP-TEAM-WORKTREES/ })
    const earlier = notices.filter({ hasText: /^DESKTOP-TEAM-(?!WORKTREES)/ })
    // Earlier notifications can still occupy all three slots when the main window returns.
    await expect(backgroundNotice.or(earlier.nth(2)).first()).toBeVisible()
    if ((await earlier.count()) === 3) {
        assert.equal(savedTeamResult(pending.id).notified, 0)
        await earlier.first().locator('.message-close').click()
    }
    await expect(backgroundNotice).toHaveCount(1)
    await expect(page.locator('#workspace-alarm-stack .message-item[inert]')).toHaveCount(0)
    await expect(backgroundNotice).toHaveCSS('opacity', '1')
    await expect(backgroundNotice).toBeInViewport()
    assert.equal(savedTeamResult(pending.id).notified, 1)
    assert.equal(
        await invoke('acknowledge_agent_team_result', { account: null, workId: pending.id, action: 'notify' }),
        false,
    )
    await page.screenshot({ path: join(output, 'desktop-team-background.png') })
    await backgroundNotice.getByRole('button', { name: '打开原会话' }).click()
    await expect(integration.getByRole('status')).toHaveText('任务已结束', { timeout: 45000 })
    await expect.poll(() => savedTeamResult(pending.id)?.unread).toBe(0)
    assert.deepEqual(
        await invoke('list_agent_team_activity', { account: null }).then((tasks) =>
            tasks.filter((task) => task.id === pending.id),
        ),
        [],
    )
    const integrated = savedProject(scenario).view.teamPlan
    assert.deepEqual(integrated.report.written, [samplePath, worktreeNotes])
    assert.equal(integrated.report.reviews.length, 1)
    assert.equal(integrated.report.checks.length, 1)
    assert.equal(await readFile(join(project, worktreeNotes), 'utf8'), 'verification complete\n')
    assert.equal(git('rev-parse', 'HEAD'), gitHead)
    assert.deepEqual(await readFile(join(project, '.git', 'index')), index)
    assert(!existsSync(join(project, '.git', 'worktrees')))
    await expect.poll(() => savedProject(scenario).view.teamPlan.worktrees ?? []).toEqual([])
    assert(pending.teamPlan.worktrees.every((path) => !existsSync(path)))
    await expect(integration.getByText('保留的 Git 工作树', { exact: true })).toHaveCount(0)
    await leaveEngineering()
    await expect(backgroundNotice).toHaveCount(0)
    await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: 'Agent' }).click()
    await checkCalls(11)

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
    assert.match(await readFile(join(project, samplePath), 'utf8'), /Verify excess completion/)
    assert.equal(await readFile(nativeFile, 'utf8'), 'native fixture written')
    await mode('工作台')
    await sidebar()
        .getByRole('button', { name: /DESKTOP-WORKBENCH/ })
        .first()
        .click()
    await expect(page.locator('.agent-chat')).toContainText('桌面待办已批准')
    assert.deepEqual(savedTasks(), [todo])
    await desktopPet(false)
    const beforeAccountSwitches = await readFile(join(project, samplePath), 'utf8')

    async function changeService(origin) {
        await rail.getByRole('button', { name: '设置', exact: true }).click()
        const general = rail.getByRole('button', { name: '通用', exact: true })
        if (await general.isVisible()) await general.click()
        const address = page.getByLabel('服务地址', { exact: true })
        await address.fill(origin)
        await page.getByRole('button', { name: '测试连接', exact: true }).click()
        await expect(page.getByRole('status').filter({ hasText: '已连接到 Aye v1' })).toBeVisible()
        await page.getByRole('button', { name: '保存地址', exact: true }).click()
        await expect(page.getByRole('region', { name: '当前配置' })).toContainText(origin)
    }
    async function login(username, nickname) {
        await page.getByRole('button', { name: '账号登录', exact: true }).first().click()
        await page.getByLabel('用户名', { exact: true }).fill(username)
        await page.getByLabel('密码', { exact: true }).fill(fixturePassword)
        await page.getByRole('button', { name: '登录工作台', exact: true }).click()
        await expect(page.getByRole('button', { name: '我的账号：' + nickname })).toBeVisible()
    }
    async function signOut(nickname) {
        await page.getByRole('button', { name: '我的账号：' + nickname }).click()
        await page.getByRole('button', { name: '退出登录', exact: true }).click()
        await expect(page.getByRole('button', { name: '我的账号：' + nickname })).toHaveCount(0)
    }
    const oldApproval = (account, { id: workId, approval }) =>
        page.evaluate(
            async (args) => {
                try {
                    await window.__TAURI_INTERNALS__.invoke('decide_agent_project_work', args)
                    return 'accepted'
                } catch (error) {
                    return error
                }
            },
            { account, workId, approval, decision: 'allow' },
        )
    const openEngineering = async () => {
        await rail.getByRole('button', { name: 'Agent', exact: true }).click()
        await mode('工程开发')
    }
    const primary = { origin: firstOrigin, userId: 'desktop-primary' }
    const secondary = { origin: firstOrigin, userId: 'desktop-secondary' }
    const sameUserOtherService = { ...primary, origin: secondOrigin }
    await changeService(firstOrigin)
    await login('primary', '验收账号甲')
    await openEngineering()
    await createTeam()
    await openTeamTask('DESKTOP-TEAM-ACCOUNT-SWITCH')
    await expect(allowTeamEdit()).toBeVisible({ timeout: 30000 })
    const pendingAccountWork = savedProject(scenario)
    assert.equal(pendingAccountWork.owner, JSON.stringify([primary.origin, primary.userId]))
    const priorApproval = pendingAccountWork.view
    assert(priorApproval.approval)
    await signOut('验收账号甲')
    await expect.poll(() => firstAccount.events).toContainEqual(['logout', primary.userId])
    await login('secondary', '验收账号乙')
    await openEngineering()
    await expect(sidebar().getByRole('button', { name: /^DESKTOP-TEAM-ACCOUNT-SWITCH/ })).toHaveCount(0)
    assert.deepEqual(await invoke('list_agent_team_activity', { account: secondary }), [])
    assert.equal(await oldApproval(secondary, priorApproval), 'stale')
    assert.equal(await oldApproval(primary, priorApproval), 'stale')
    await signOut('验收账号乙')
    await expect.poll(() => firstAccount.events).toContainEqual(['logout', secondary.userId])
    await login('primary', '验收账号甲')
    await openEngineering()
    await sidebar()
        .getByRole('button', { name: /^DESKTOP-TEAM-ACCOUNT-SWITCH/ })
        .click()
    await expect(allowTeamEdit()).toHaveCount(0)
    await expect.poll(() => savedProject(scenario).view.approval).toBeNull()
    assert.equal(await oldApproval(primary, priorApproval), 'stale')
    await checkCalls(5)

    teamDisconnected = false
    await openTeamTask('DESKTOP-TEAM-SERVICE-SWITCH')
    await expect.poll(() => step, { timeout: 30000 }).toBe(1)
    assert.equal(savedProject(scenario).owner, pendingAccountWork.owner)
    await changeService(secondOrigin)
    await expect.poll(() => firstAccount.events.filter(([event]) => event === 'logout')).toHaveLength(3)
    await expect.poll(() => teamDisconnected).toBe(true)
    await expect.poll(engineProcesses).toBe(0)
    await expect.poll(() => savedProject(scenario).view.status).toMatch(/^(paused|interrupted)$/)
    await login('primary', '验收账号甲')
    await openEngineering()
    await expect(sidebar().getByRole('button', { name: /^DESKTOP-TEAM-(SERVICE|ACCOUNT)-SWITCH/ })).toHaveCount(0)
    assert.deepEqual(await invoke('list_agent_team_activity', { account: sameUserOtherService }), [])
    assert.equal(await oldApproval(sameUserOtherService, priorApproval), 'stale')
    assert.deepEqual(secondAccount.events, [['login', primary.userId]])
    assert.deepEqual(firstAccount.errors, [])
    assert.deepEqual(secondAccount.errors, [])
    assert.equal(savedProject(scenario).view.approval, null)
    assert.equal(await readFile(join(project, samplePath), 'utf8'), beforeAccountSwitches)
    await checkCalls(1)
    assert.equal(calls.length, expectedRequests)
    await close()
    await expect.poll(engineProcesses).toBe(0)
    console.log(`Windows WebView acceptance passed with ${calls.length} provider requests.`)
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
    for (const server of [model, firstAccount.server, secondAccount.server]) {
        server.closeAllConnections()
        server.close()
    }
}
