import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'

import { moduleTests, playwrightGrep, selectChecks } from '../scripts/test-scopes.mjs'

function* businessTestTitles(suites, parents = []) {
  for (const suite of suites) {
    const titlePath = [...parents, suite.title]
    for (const spec of suite.specs) {
      if (spec.file !== 'test-environment.spec.ts' && spec.tests.some(test => test.expectedStatus === 'passed')) {
        yield [...titlePath, spec.title, ...spec.tags.map(tag => `@${tag}`)].join(' ')
      }
    }
    yield* businessTestTitles(suite.suites ?? [], titlePath)
  }
}

test('every browser module selects a runnable business test from the Playwright catalog', () => {
  const output = execFileSync(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', '--list', '--reporter=json'], {
    cwd: new URL('../', import.meta.url),
    encoding: 'utf8',
    env: { ...process.env, AYE_E2E_DEV: '1' },
  })
  const titles = [...businessTestTitles(JSON.parse(output).suites)]
  const missing = Object.keys(moduleTests).filter(module => {
    const grep = new RegExp(playwrightGrep([module]))
    return !titles.some(title => grep.test(title))
  })
  assert.deepEqual(missing, [], '以下模块未匹配可在开发模式运行的业务用例，请检查测试文件名或模块标签')
})

test('feature-local files only select their own tests', () => {
  for (const [path, module] of [
    ['src/features/project-todos/calendar/TodoCalendar.vue', 'calendar'],
    ['src/localization/messages/calendar/en-US.json', 'calendar'],
    ['src/features/project-todos/habits/HabitPlanner.vue', 'habits'],
    ['src/features/project-todos/ProjectColumn.vue', 'todos'],
    ['src/features/project-todos/TaskDeleteButton.vue', 'todo-agenda'],
    ['src/features/project-todos/use-today-tasks.ts', 'home-tasks'],
    ['src/features/notes/NotesPage.vue', 'notes'],
    ['src/features/fantasy-assistant/characters/CharacterProfileCard.vue', 'fantasy'],
    ['src/features/fantasy-assistant/characters/CharacterMetricReading.vue', 'fantasy'],
    ['src/features/workbench/SortableBookmark.vue', 'bookmarks'],
    ['src/features/workbench/BookmarkCard.vue', 'bookmarks'],
    ['tests/note-catalog.spec.ts', 'notes'],
    ['playwright.notes.config.ts', 'notes'],
    ['tests/habit-contract.spec.ts', 'habits'],
  ]) {
    const plan = selectChecks([path])
    assert.deepEqual(plan.web, [module], path)
    assert.equal(plan.source, true, path)
    assert.equal(plan.server || plan.windows || plan.package, false, path)
  }
})

test('expands shared task and note data to the consumers and both sides of the API', () => {
  const contract = selectChecks(['server/tests/fixtures/project-todo-commands.json'])
  assert.deepEqual(contract.web, ['calendar', 'home-tasks', 'todos'])
  assert.equal(contract.server, true)
  assert.equal(contract.windows, false)

  for (const path of [
    'tests/task-dates.spec.ts', 'playwright.dates.config.ts',
  ]) {
    const dateTests = selectChecks([path])
    assert.deepEqual(dateTests.web, ['calendar', 'home-tasks', 'todo-agenda', 'todos'], path)
    assert.equal(dateTests.source, true, path)
    assert.equal(dateTests.server || dateTests.windows, false, path)
  }
  for (const [file, modules] of [
    ['task-planning.ts', ['calendar', 'habits', 'home-tasks', 'todo-agenda', 'todos']],
    ['local-todo-storage.ts', ['calendar', 'habits', 'home-tasks', 'todos']],
  ]) {
    const path = `src/features/project-todos/${file}`
    const shared = selectChecks([path])
    assert.deepEqual(shared.web, modules, path)
    assert.equal(shared.source, true, path)
    assert.equal(shared.server || shared.windows, false, path)
  }

  const data = selectChecks(['src/features/project-todos/WorkspaceSettings.vue'])
  assert.deepEqual(data.web, ['account', 'bookmarks', 'habits', 'notes', 'todos'])
  const transfer = selectChecks(['src/contracts/todo-exchange.ts'])
  assert.equal(transfer.server, true)
  assert.deepEqual(transfer.web, ['calendar', 'home-tasks', 'todos'])
  const agenda = selectChecks(['src/features/project-todos/TaskAgenda.vue'])
  assert.deepEqual(agenda.web, ['home-tasks', 'todo-agenda'])
  assert.equal(agenda.source, true)
  assert.equal(agenda.server || agenda.windows || agenda.package, false)
  assert.deepEqual(selectChecks(['src/features/project-todos/TodoCardGrid.vue']).web, ['habits', 'todo-agenda'])
  for (const sharedForm of ['TaskCaptureDialog.vue', 'TodoEditorDialog.vue']) {
    assert.deepEqual(selectChecks([`src/features/project-todos/${sharedForm}`]).web, ['calendar', 'home-tasks', 'todos'])
  }

  const notes = selectChecks(['src/features/notes/notes-data.ts', 'src/contracts/notes.ts'])
  assert.deepEqual(notes.web, ['home-notes', 'notes'])
  assert.equal(notes.server, true)
  const bookmarkIcons = selectChecks(['server/src/modules/bookmarks/favicon.ts'])
  assert.deepEqual(bookmarkIcons.web, ['bookmarks'])
  assert.equal(bookmarkIcons.server, true)
})

test('server module files select their client consumers', () => {
  for (const [path, modules] of [
    ['server/src/modules/project-todos/routes.ts', ['calendar', 'home-tasks', 'todos']],
    ['server/src/modules/project-todos/repository.ts', ['calendar', 'home-tasks', 'todos']],
    ['server/src/modules/notes/routes.ts', ['home-notes', 'notes']],
    ['server/src/modules/notes/maintenance.ts', ['home-notes', 'notes']],
    ['server/src/modules/agent-providers/routes.ts', ['agent']],
  ]) {
    const plan = selectChecks([path])
    assert.deepEqual(plan.web, modules, path)
    assert.equal(plan.source && plan.server, true, path)
    assert.equal(plan.windows || plan.package, false, path)
  }
})

test('habit protocol changes select both the browser and server checks', () => {
  for (const path of [
    'src/contracts/habits.ts',
    'server/src/modules/habits/routes.ts',
    'server/src/modules/habits/schema.ts',
    'server/src/modules/habits/changes.ts',
    'server/src/modules/habits/repository.ts',
    'server/tests/fixtures/habit-delta.json',
    'server/tests/habit-contract.test.mjs',
  ]) {
    const plan = selectChecks([path])
    assert.deepEqual(plan.web, ['habits'], path)
    assert.equal(plan.server, true, path)
    assert.equal(plan.windows || plan.package, false, path)
  }
})

test('workbench pages select their direct browser consumers', () => {
  for (const file of ['WorkbenchDashboard.vue', 'dashboard.css', 'home.ts']) {
    assert.deepEqual(selectChecks(['src/features/workbench/' + file]).web, ['bookmarks', 'home', 'home-notes', 'home-tasks', 'shell'])
  }
  assert.deepEqual(selectChecks(['src/features/workbench/HomeComposer.vue']).web, ['agent', 'bookmarks', 'home', 'home-notes', 'home-tasks', 'settings'])
  for (const [path, modules] of [
    ['src/features/account/AccountDialogs.vue', ['account']],
    ['src/features/account/admin/AdminPanel.vue', ['admin']],
    ['src/features/account/admin/admin-api.ts', ['admin']],
    ['src/features/account/ServiceSettings.vue', ['account', 'settings']],
    ['src/features/settings/SettingsPage.vue', ['settings']],
    ['src/features/settings/search-preferences.ts', ['home', 'settings']],
    ['src/features/settings/LanguageSettings.vue', ['localization', 'settings']],
    ['src/features/components/catalog.ts', ['components']],
    ['src/features/agent/AgentPage.vue', ['agent']],
    ['src/features/agent/AgentShortcuts.vue', ['agent', 'shell']],
    ['src/features/agent/workspace-icons.ts', ['agent', 'shell']],
    ['src/features/agent/sidebar-actions.css', ['agent', 'shell']],
    ['src/features/agent/ComposerChoices.vue', ['agent']],
    ['src/features/agent/project-engines.ts', ['agent']],
    ['src/features/agent/ProjectComposer.vue', ['agent']],
    ['src/features/agent/ProjectReview.vue', ['agent']],
    ['src/features/agent/project-work.ts', ['agent', 'shell']],
    ['src/features/agent/project-files.ts', ['agent']],
    ['src/features/agent/chat.ts', ['agent']],
    ['src/features/agent/ChatPanel.vue', ['agent']],
    ['src/features/agent/ChatLibrary.vue', ['agent']],
    ['src/features/agent/ChatAttachments.vue', ['agent']],
    ['src/features/agent/AgentSectionActions.vue', ['agent', 'shell']],
    ['src/features/agent/SessionLinks.vue', ['agent', 'shell']],
    ['src/features/agent/ChatSessionLinks.vue', ['agent', 'shell']],
    ['src/features/agent/ProjectSessionLinks.vue', ['agent', 'shell']],
    ['src/shared/chat/ChatComposer.vue', ['agent']],
    ['src/shared/markdown/MarkdownDocument.vue', ['agent', 'notes']],
    ['src/shared/markdown/highlighting.ts', ['agent', 'notes']],
    ['src/features/agent/ProviderPanel.vue', ['agent']],
    ['src/features/agent/provider-settings.ts', ['agent']],
    ['tests/agent.spec.ts', ['agent']],
    ['src/localization/messages/component-previews/en-US.json', ['components']],
    ['src/localization/messages/agent/en-US.json', ['agent']],
    ['src/localization/messages/admin/en-US.json', ['admin']],
    ['src/localization/pagination.ts', ['admin', 'components']],
    ['tests/account.spec.ts', ['account', 'admin', 'settings']],
  ]) {
    const plan = selectChecks([path])
    assert.deepEqual(plan.web, modules, path)
    assert.equal(plan.source, true, path)
    assert.equal(plan.server || plan.windows || plan.package, false, path)
  }

  for (const path of [
    'src/features/agent/AgentRouting.vue',
    'src/features/agent/project-directory.ts',
    'src/contracts/agent-engine.ts',
    'src/desktop/agent-engine.ts',
    'src/contracts/agent-provider.ts',
    'src/contracts/agent-chat.ts',
    'src/contracts/agent-projects.ts',
    'src/desktop/agent-projects.ts',
    'src-tauri/src/agent/projects.rs',
    'src-tauri/src/agent/projects/work/permissions.rs',
    'src-tauri/src/agent/projects/work/history.rs',
    'src-tauri/src/agent/projects/work/queue.rs',
    'src-tauri/src/agent/projects/work/runner.rs',
    'src-tauri/src/agent/projects/work/runner/acp.rs',
    'src-tauri/src/agent/projects/work/runner/acp/http.rs',
    'src-tauri/src/agent/projects/work/runner/acp/mcp.rs',
    'src-tauri/src/agent.rs',
    'src-tauri/src/agent/opencode.rs',
    'src-tauri/src/agent/opencode/install.rs',
    'src-tauri/src/agent/opencode/acp.rs',
    'src/desktop/agent-chat.ts',
    'src-tauri/src/agent/chat.rs',
    'src-tauri/src/agent/chat/tests.rs',
    'src-tauri/src/agent/chat/engine/tests.rs',
    'src-tauri/src/agent/chat/engine.rs',
    'src-tauri/src/agent/chat/history.rs',
    'src-tauri/src/agent/chat/shared.rs',
    'src-tauri/src/agent/chat/attachments.rs',
    'src/desktop/agent-provider.ts',
    'src-tauri/src/agent/provider/store.rs',
    'src-tauri/src/agent/provider/connection.rs',
    'src-tauri/src/agent/key-dialog.rc',
    'src-tauri/src/agent/windows.rs',
    'src-tauri/src/agent/probe.rs',
  ]) {
    const plan = selectChecks([path])
    assert.deepEqual(plan.web, ['agent'], path)
    assert.equal(plan.windows, true, path)
    assert.equal(plan.server, false, path)
  }

  const adminApi = selectChecks(['server/src/modules/admin/routes.ts'])
  assert.deepEqual(adminApi.web, ['account', 'admin'])
  assert.equal(adminApi.server, true)
  const adminTests = selectChecks(['server/tests/admin.test.mjs'])
  assert.deepEqual(adminTests.web, [])
  assert.equal(adminTests.server, true)
  for (const path of ['src/app/pages.ts', 'src/ui/index.ts', 'src/features/account/account.ts', 'src/features/account/session.ts', 'src/localization/index.ts', 'tests/localization.spec.ts']) {
    assert.equal(selectChecks([path]).web, 'full', path)
  }
})

test('workbench test tags keep unrelated navigation, admin and gallery cases out of local runs', () => {
  const matches = (module, title) => new RegExp(playwrightGrep([module])).test(title)
  const signIn = 'account.spec.ts member cannot open admin @account @admin'
  const admin = 'account.spec.ts admin audit pagination @admin'
  const search = 'workbench-home.spec.ts search preference @home @settings'
  const gallery = 'workbench.spec.ts gallery controls @components'
  const agent = 'workbench.spec.ts Agent keyboard entry @agent @shell'
  const fantasy = 'workbench.spec.ts fantasy navigation'
  assert.equal(matches('account', signIn), true)
  assert.equal(matches('account', 'project-todos.spec.ts retries all data sets @account'), true)
  assert.equal(matches('account', admin), false)
  assert.equal(matches('admin', signIn) && matches('admin', admin), true)
  assert.equal(matches('settings', search) && matches('home', search), true)
  assert.equal(matches('settings', 'theme.spec.ts palette settings'), true)
  assert.equal(matches('components', gallery), true)
  assert.equal(matches('components', agent) || matches('shell', gallery), false)
  assert.equal(matches('agent', agent) && matches('shell', agent), true)
  assert.equal(matches('agent', fantasy) || matches('components', fantasy), false)
})

test('docs and infrastructure select different gates and unknown paths fall back safely', () => {
  const docs = selectChecks(['docs/modules/README.md', 'AGENTS.md', 'server/README.md'])
  assert.deepEqual(docs.web, [])
  assert.equal(docs.source || docs.server || docs.windows || docs.package, false)

  const native = selectChecks(['src-tauri/src/main.rs', 'src/ui/Button.vue'])
  assert.equal(native.web, 'full')
  assert.equal(native.windows, true)
  assert.equal(native.server, false)

  for (const path of ['src/shared/workspace.ts', 'src/desktop/workspace.ts', 'src-tauri/src/workspace/board.rs']) {
    const plan = selectChecks([path])
    assert.equal(plan.web, 'full')
    assert.equal(plan.windows && !plan.reasons[0].unknown, true)
  }
  const reminderMaps = selectChecks(['src/features/fantasy-assistant/recognition/fengyao-maps.json'])
  assert.deepEqual(reminderMaps.web, ['fantasy'])
  assert.equal(reminderMaps.windows, true)
  const ocrWorker = selectChecks(['tools/chat-ocr/resources.json', 'tools/chat-ocr/check-resources.mjs'])
  assert.equal(ocrWorker.windows, true)
  assert.equal(ocrWorker.server, false)

  for (const path of ['.github/workflows/verify.yml', 'scripts/test-scopes.mjs']) {
    const infrastructure = selectChecks([path])
    assert.equal(infrastructure.web, 'full', path)
    assert.equal(infrastructure.server && infrastructure.windows, true, path)
  }

  for (const path of ['server/src/security.ts', 'server/src/modules/account/access.ts', 'server/src/modules/admin/credentials.ts', 'server/migrations/012_example.sql']) {
    const shared = selectChecks([path])
    assert.equal(shared.web, 'full', path)
    assert.equal(shared.server, true, path)
  }
  for (const file of ['catalog', 'preferences', 'colors', 'art', 'appearance']) {
    assert.equal(selectChecks([`src/features/settings/theme-${file}.ts`]).web, 'full')
  }
  const tabs = selectChecks(['src/ui/Tabs.vue'])
  assert.equal(tabs.web, 'full')
  assert.equal(tabs.package, false)

  const unknown = selectChecks(['unclassified.txt'])
  assert.equal(unknown.web, 'full')
  assert.equal(unknown.server && unknown.windows && unknown.reasons[0].unknown, true)
})

test('test selectors match whole module tags and include the API isolation check', () => {
  const home = new RegExp(playwrightGrep(['home']))
  assert.match('workbench-home.spec.ts home layout @home', home)
  assert.doesNotMatch('workbench-home.spec.ts today choices @home-tasks', home)
  assert.doesNotMatch('workbench-home.spec.ts bookmark layout @bookmarks', home)
  const calendar = new RegExp(playwrightGrep(['calendar']))
  assert.match('calendar.spec.ts renders day cells', calendar)
  assert.match('task-dates.spec.ts calendar grid dates @calendar', calendar)
  assert.doesNotMatch('task-dates.spec.ts today classification @todos @home-tasks', calendar)
  const todos = new RegExp(playwrightGrep(['todos']))
  assert.match('task-dates.spec.ts task planning @todos', todos)
  assert.doesNotMatch('task-dates.spec.ts calendar grid dates @calendar', todos)
  assert.match('task-dates.spec.ts today classification @todos @home-tasks', new RegExp(playwrightGrep(['home-tasks'])))
  assert.match('localization.spec.ts English week view @calendar', calendar)

  const agenda = new RegExp(playwrightGrep(['todo-agenda']))
  const agendaCase = 'project-todos.spec.ts completes the upcoming task @todo-agenda'
  const projectCase = 'project-todos.spec.ts reorders the project board'
  const contractCase = 'project-todo-contract.spec.ts validates shared commands'
  assert.match(agendaCase, agenda)
  assert.match(agendaCase, todos)
  assert.doesNotMatch(projectCase, agenda)
  assert.match(projectCase, todos)
  assert.doesNotMatch(contractCase, agenda)
  assert.match(contractCase, todos)
  assert.match('test-environment.spec.ts isolates API', agenda)

  const homeTasks = new RegExp(playwrightGrep(['home-tasks']))
  const homeNotes = new RegExp(playwrightGrep(['home-notes']))
  const todayPreview = 'workbench-home.spec.ts today preview @home @home-tasks'
  const notesPreview = 'workbench-home.spec.ts recent notes @home @home-notes'
  assert.match(todayPreview, homeTasks)
  assert.doesNotMatch(notesPreview, homeTasks)
  assert.match(notesPreview, homeNotes)
  assert.doesNotMatch(todayPreview, homeNotes)
  assert.doesNotMatch('notes.spec.ts opens the editor', homeNotes)
  assert.match('test-environment.spec.ts isolates API', calendar)
  assert.throws(() => playwrightGrep(['calender']), /未知模块/)
})
