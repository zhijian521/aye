import assert from 'node:assert/strict'
import { test } from 'node:test'

import { playwrightGrep, selectChecks } from '../scripts/test-scopes.mjs'

test('feature-local files only select their own tests', () => {
  for (const [path, module] of [
    ['src/features/project-todos/calendar/TodoCalendar.vue', 'calendar'],
    ['src/localization/messages/calendar/en-US.json', 'calendar'],
    ['src/features/project-todos/habits/HabitPlanner.vue', 'habits'],
    ['src/features/project-todos/ProjectColumn.vue', 'todos'],
    ['src/features/project-todos/use-today-tasks.ts', 'home-tasks'],
    ['src/features/notes/NotesPage.vue', 'notes'],
    ['src/features/workbench/SortableBookmark.vue', 'bookmarks'],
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
    'src/features/project-todos/task-planning.ts', 'tests/task-dates.spec.ts', 'playwright.dates.config.ts',
  ]) {
    const dateTests = selectChecks([path])
    assert.deepEqual(dateTests.web, ['calendar', 'home-tasks', 'todos'], path)
    assert.equal(dateTests.source, true, path)
    assert.equal(dateTests.server || dateTests.windows, false, path)
  }

  const notes = selectChecks(['src/features/notes/notes-data.ts', 'src/contracts/notes.ts'])
  assert.deepEqual(notes.web, ['home-notes', 'notes'])
  assert.equal(notes.server, true)
  assert.deepEqual(selectChecks(['server/src/modules/notes/routes.ts']).web, ['home-notes', 'notes'])
})

test('docs and infrastructure select different gates and unknown paths fall back safely', () => {
  const docs = selectChecks(['docs/modules/README.md', 'AGENTS.md', 'server/README.md'])
  assert.deepEqual(docs.web, [])
  assert.equal(docs.source || docs.server || docs.windows || docs.package, false)

  const native = selectChecks(['src-tauri/src/main.rs', 'src/ui/Button.vue'])
  assert.equal(native.web, 'full')
  assert.equal(native.windows, true)
  assert.equal(native.server, false)

  for (const path of ['.github/workflows/verify.yml', 'scripts/test-scopes.mjs']) {
    const infrastructure = selectChecks([path])
    assert.equal(infrastructure.web, 'full', path)
    assert.equal(infrastructure.server && infrastructure.windows, true, path)
  }

  for (const path of ['server/src/security.ts', 'server/src/modules/admin/credentials.ts', 'server/migrations/012_example.sql']) {
    const shared = selectChecks([path])
    assert.equal(shared.web, 'full', path)
    assert.equal(shared.server, true, path)
  }
  assert.equal(selectChecks(['src/features/settings/theme-preferences.ts']).web, 'full')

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
  assert.match('test-environment.spec.ts isolates API', calendar)
  assert.throws(() => playwrightGrep(['calender']), /未知模块/)
})
