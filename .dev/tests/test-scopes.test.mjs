import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { formatCache, unformatted } from '../scripts/format.mjs'

import { fingerprint, record, reusable } from '../scripts/frontend-build.mjs'
import { checkFiles, styleProblems, withFormatFiles } from '../scripts/style-check.mjs'
import {
    browserGrep,
    jobOutputs,
    logicGrep,
    moduleById,
    moduleCatalog,
    moduleTests,
    playwrightGrep,
    selectChecks,
} from '../scripts/test-scopes.mjs'
import { logicSpecs } from '../scripts/module-catalog.mjs'
import { typeChecks } from '../scripts/typecheck.mjs'

const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url))

test('desktop pet changes include native and shell checks', () => {
    for (const path of [
        'app/pet.html',
        'app/src/app/pet/main.ts',
        'app/src/app/pet-links.ts',
        'app/src/app/pet/reactions.ts',
        'app/src/app/pet/PawMenu.vue',
        'app/src/app/pet/paw-menu.ts',
        'app/src/desktop/pet.ts',
        'app/src-tauri/src/pet.rs',
        'app/src-tauri/src/pet/reminder.rs',
        'app/src/features/settings/desktop-pet.ts',
        'app/src/features/settings/pet-behavior.ts',
        'app/src/contracts/pet.ts',
        'app/src/features/settings/PetAssistant.vue',
        'app/src/features/settings/pet-drop.ts',
    ]) {
        const plan = selectChecks([path])
        assert.deepEqual(
            new Set(plan.web),
            new Set([
                'settings.pet',
                'shell',
                'home.composer',
                'home-tasks',
                'notes',
                'agent.composer',
                'agent.chat',
                'agent.assistant',
                'agent.project',
                'todos',
                'habits',
                'fantasy.alarm',
                'reminders',
            ]),
        )
        assert.equal(plan.windows, true)
        assert.deepEqual(plan.reasons[0].modules, ['settings.pet'])
    }
    assert.equal(selectChecks(['app/src/app/brand.svg']).windows, true)
    assert.deepEqual(
        new Set(selectChecks(['app/src/shared/read-attachment.ts']).web),
        new Set(['settings.pet', 'agent.chat', 'agent.composer']),
    )
    assert.deepEqual(
        new Set(selectChecks(['app/src/localization/messages/settings/zh-CN.json']).web),
        new Set(['settings', 'settings.pet']),
    )
})

function* businessTests(suites, parents = []) {
    for (const suite of suites) {
        const titlePath = [...parents, suite.title]
        for (const spec of suite.specs) {
            if (
                spec.file !== 'test-environment.spec.ts' &&
                spec.tests.some((test) => test.expectedStatus === 'passed')
            ) {
                yield {
                    file: spec.file,
                    tags: spec.tags,
                    title: [...titlePath, spec.title, ...spec.tags.map((tag) => `@${tag}`)].join(' '),
                }
            }
        }
        yield* businessTests(suite.suites ?? [], titlePath)
    }
}

// 归属断言共用同一份只读清单。两种模式各自从 Playwright 取一次，不跨进程复用。
const catalogs = new Map()
function browserCatalog(mode) {
    if (catalogs.has(mode)) return catalogs.get(mode)
    const output = execFileSync(
        process.execPath,
        [
            'node_modules/@playwright/test/cli.js',
            'test',
            '--config',
            '.dev/playwright/playwright.config.ts',
            '--list',
            '--reporter=json',
        ],
        {
            cwd: new URL('../../', import.meta.url),
            encoding: 'utf8',
            env: { ...process.env, AYE_E2E_DEV: mode },
        },
    )
    const catalog = [...businessTests(JSON.parse(output).suites)]
    catalogs.set(mode, catalog)
    return catalog
}

test('production and development catalogs cover every module and spec without losing shared scenarios', () => {
    const catalog = browserCatalog('0')
    const dev = browserCatalog('1')
    assert.deepEqual(
        dev,
        catalog.filter((row) => !row.tags.includes('production')),
    )
    for (const [module, required, excluded, cases] of [
        [
            'home-notes.display',
            ['home-notes', 'notes', 'theme'],
            ['home-sync', 'bookmarks', 'account'],
            [
                'six most recent notes',
                'refocusing home',
                'another window',
                'recent covers',
                'encrypted notes keep previews',
            ],
        ],
        [
            'reminders.card',
            ['reminders', 'fantasy-tools', 'localization'],
            ['account', 'agent', 'desktop-pet', 'reminder-schedule'],
            [
                'keeps focus when toggled',
                'long alarm names',
                'write failure',
                'English fantasy events',
                'habit reminder stops',
            ],
        ],
    ]) {
        const pattern = new RegExp(playwrightGrep([module]))
        const rows = dev.filter((row) => pattern.test(row.title))
        const files = new Set(rows.map((row) => row.file))
        for (const name of cases)
            assert.ok(
                rows.some((row) => row.title.includes(name)),
                module + ' missing ' + name,
            )
        for (const file of required) assert.ok(files.has(file + '.spec.ts'), module + ' missing ' + file)
        for (const file of excluded) assert.ok(!files.has(file + '.spec.ts'), module + ' included ' + file)
    }
    const all = new RegExp(playwrightGrep(Object.keys(moduleTests)))
    const perFile = new Map()
    for (const { file, tags, title } of catalog) {
        for (const tag of tags)
            assert.ok(['production', 'logic'].includes(tag) || Object.hasOwn(moduleTests, tag), title)
        assert.match(title, all, '缺少模块归属 · ' + title)
        if (!perFile.has(file)) {
            const { web } = selectChecks(['.dev/tests/' + file])
            perFile.set(file, web === 'full' ? null : new RegExp(playwrightGrep(web)))
        }
        const selected = perFile.get(file)
        if (selected) assert.match(title, selected, '修改该文件时漏选 · ' + title)
    }
    const titles = dev.map((test) => test.title)
    const missing = Object.keys(moduleTests).filter((module) => {
        const grep = new RegExp(playwrightGrep([module]))
        return !titles.some((title) => grep.test(title))
    })
    assert.deepEqual(missing, [], '以下模块未匹配可在开发模式运行的业务用例，请检查测试文件名或模块标签')
})

test('a spec file is selected as a whole by one module only and other modules select their own tags', () => {
    const owners = new Map()
    for (const module of moduleCatalog)
        for (const file of module.testFiles) owners.set(file, [...(owners.get(file) ?? []), module.id])
    assert.deepEqual(
        [...owners].filter(([, ids]) => ids.length > 1),
        [],
        '同一文件被多个模块整份选中，其余模块应改用标签',
    )
    const catalog = browserCatalog('1')
    for (const [module, file, included, excluded] of [
        [
            'calendar.view',
            'calendar',
            ['calendar long press moves one task', 'calendar keyboard rescheduling'],
            ['share capture, edits, completion', 'solar term and holiday'],
        ],
        [
            'core.theme',
            'theme',
            ['storage errors do not prevent switching', 'each palette keeps text'],
            ['appearance validates individual fields', 'all palettes match live surfaces'],
        ],
    ]) {
        const pattern = new RegExp(playwrightGrep([module]))
        const rows = catalog.filter((row) => pattern.test(row.title))
        assert.ok(
            rows.some((row) => row.file === file + '.spec.ts'),
            module + ' 未选中 ' + file,
        )
        for (const name of included)
            assert.ok(
                rows.some((row) => row.title.includes(name)),
                module + ' missing ' + name,
            )
        for (const name of excluded)
            assert.ok(!rows.some((row) => row.title.includes(name)), module + ' included ' + name)
    }
    const parent = new RegExp(playwrightGrep(['calendar']))
    assert.ok(
        catalog.filter((row) => row.file === 'calendar.spec.ts').every((row) => parent.test(row.title)),
        '父模块仍整份选中日历用例',
    )
})

test('the module registry keeps stable IDs and links only to existing code and documents', () => {
    const stableIds = [
        'calendar',
        'todos',
        'todo-agenda',
        'habits',
        'notes',
        'home',
        'home-tasks',
        'home-notes',
        'bookmarks',
        'account',
        'admin',
        'settings',
        'components',
        'agent',
        'shell',
        'fantasy',
        'localization',
    ]
    for (const id of stableIds) assert.equal(moduleById.has(id), true, `stable module ID ${id}`)

    assert.equal(moduleById.size, moduleCatalog.length, '重复的模块 ID')
    for (const module of moduleCatalog) {
        assert.match(module.id, /^[a-z][a-z0-9.-]*$/)
        for (const id of [...module.consumers, ...module.tags]) assert.ok(moduleById.has(id), module.id + ' → ' + id)
        for (const file of module.testFiles)
            assert.ok(existsSync(resolve(repositoryRoot, '.dev/tests', file + '.spec.ts')), file)
        const plan = selectChecks([], [module.id])
        if (plan.web !== 'full') for (const id of plan.web) assert.ok(Object.hasOwn(moduleTests, id), id)
        assert.ok(plan.web.length || plan.server || plan.windows || plan.package, module.id)
        if (module.parent) assert.equal(moduleById.has(module.parent), true, `${module.id} parent`)
        for (const path of [...module.paths, ...module.docs]) {
            assert.equal(existsSync(resolve(repositoryRoot, path.split('#')[0])), true, `${module.id}: ${path}`)
        }
        for (const path of module.paths) {
            const { reasons } = selectChecks([path])
            assert.ok(reasons[0].modules.includes(module.id), path + ' 未关联到 ' + module.id)
        }
    }
})

test('shared sortable grids, market writes and page-specific illustrations select their consumers', () => {
    for (const file of [
        'app/src-tauri/src/assistant_backup/local.rs',
        'app/src/desktop/fantasy-space.ts',
        'app/src/features/fantasy-assistant/tools/FantasyLocalCopy.vue',
    ]) {
        const sync = selectChecks([file])
        assert.equal(sync.windows, true)
        assert.deepEqual(sync.web, ['account.sync', 'fantasy.backup', 'fantasy.sync'])
    }
    for (const file of [
        'app/src-tauri/src/assistant_backup/sync.rs',
        'server/src/modules/fantasy/routes.ts',
        'app/src/features/fantasy-assistant/sync.ts',
    ]) {
        const result = selectChecks([file])
        assert.equal(result.server, true)
        assert.equal(result.windows, true)
        assert.ok(result.web.includes('fantasy'))
    }
    const fantasyStore = selectChecks(['app/src-tauri/src/fantasy_store.rs'])
    assert.equal(fantasyStore.windows, true)
    assert.deepEqual(fantasyStore.web, ['fantasy'])
    assert.deepEqual(selectChecks(['app/src/features/fantasy-assistant/FantasyFilters.vue']).web, [
        'fantasy.economy',
        'fantasy.goals',
        'fantasy.resources',
    ])
    assert.deepEqual(selectChecks(['app/src/features/fantasy-assistant/FantasySummary.vue']).web, [
        'fantasy.earnings',
        'fantasy.economy',
        'fantasy.goals',
        'fantasy.overview',
    ])
    assert.deepEqual(selectChecks(['app/src/features/fantasy-assistant/goals/river-night.webp']).web, ['fantasy.goals'])
    for (const name of ['AccountBook', 'EconomyPage']) {
        assert.deepEqual(selectChecks(['app/src/features/fantasy-assistant/economy/' + name + '.vue']).web, [
            'fantasy.characters',
            'fantasy.economy',
        ])
    }
    assert.deepEqual(selectChecks(['app/src/features/fantasy-assistant/goals/icons/experience.svg']).web, [
        'fantasy.earnings',
        'fantasy.economy',
        'fantasy.goals',
        'fantasy.overview',
    ])
    assert.deepEqual(selectChecks(['app/src/features/fantasy-assistant/goals/icons/money.svg']).web, [
        'fantasy.earnings',
        'fantasy.economy',
        'fantasy.goals',
        'fantasy.overview',
    ])
    assert.deepEqual(selectChecks(['app/src/features/fantasy-assistant/earnings/waterfront.svg']).web, [
        'fantasy.earnings',
    ])
    for (const icon of ['daily', 'goods']) {
        assert.deepEqual(selectChecks(['app/src/features/fantasy-assistant/economy/icons/' + icon + '.svg']).web, [
            'fantasy.earnings',
            'fantasy.economy',
            'fantasy.overview',
        ])
    }
    for (const icon of ['armor', 'companion', 'crystal', 'tome']) {
        assert.deepEqual(selectChecks(['app/src/features/fantasy-assistant/goals/icons/' + icon + '.svg']).web, [
            'fantasy.economy',
            'fantasy.goals',
            'fantasy.overview',
        ])
    }
    assert.deepEqual(selectChecks(['app/src/features/fantasy-assistant/economy/icons/bazaar.svg']).web, [
        'fantasy.economy',
    ])
    assert.deepEqual(selectChecks(['app/src/features/fantasy-assistant/economy/market-icons.ts']).web, [
        'fantasy.earnings',
        'fantasy.economy',
        'fantasy.overview',
    ])
    for (const file of ['icons/yuan.svg', 'account-categories.ts']) {
        assert.deepEqual(selectChecks(['app/src/features/fantasy-assistant/economy/' + file]).web, [
            'fantasy.economy',
            'fantasy.overview',
        ])
    }
    assert.deepEqual(selectChecks(['app/src/shared/sortable-grid.ts']).web, [
        'bookmarks',
        'fantasy.characters',
        'fantasy.economy',
        'home.shortcuts',
    ])
    for (const tile of ['HomeTileList', 'SortableHomeTile', 'BookmarkCard']) {
        assert.deepEqual(selectChecks(['app/src/features/workbench/' + tile + '.vue']).web, [
            'bookmarks',
            'home.shortcuts',
        ])
    }
    assert.deepEqual(selectChecks(['app/src/features/fantasy-assistant/economy/automatic.ts']).web, [
        'fantasy.earnings',
        'fantasy.economy',
        'fantasy.overview',
    ])
    assert.deepEqual(selectChecks(['app/src/features/fantasy-assistant/preferences.ts']).web, [
        'fantasy.backup',
        'fantasy.economy',
        'fantasy.navigation',
        'fantasy.overview',
    ])
    assert.deepEqual(selectChecks(['app/src/features/fantasy-assistant/tools/AssistantBackup.vue']).web, [
        'fantasy.alarm',
        'fantasy.backup',
        'fantasy.earnings',
        'fantasy.economy',
    ])
    assert.deepEqual(selectChecks(['app/src/features/fantasy-assistant/earnings/ledger-writes.ts']).web, [
        'fantasy.backup',
        'fantasy.earnings',
        'fantasy.economy',
    ])
    for (const file of [
        'economy/MarketQuick.vue',
        'economy/market.ts',
        'economy/MarketIcon.vue',
        'earnings/role-links.ts',
    ]) {
        assert.deepEqual(selectChecks(['app/src/features/fantasy-assistant/' + file]).web, [
            'fantasy.earnings',
            'fantasy.economy',
        ])
    }
})

test('feature-local files only select their own tests', () => {
    for (const [path, module] of [
        ['app/src/features/project-todos/calendar/TodoCalendar.vue', 'calendar'],
        ['app/src/localization/messages/calendar/en-US.json', 'calendar'],
        ['app/src/features/project-todos/ProjectColumn.vue', 'todos.board'],
        ['app/src/features/project-todos/TaskDeleteButton.vue', 'todo-agenda'],
        ['app/src/features/project-todos/TodoArchiveDialog.vue', 'todos.archive'],
        ['app/src/features/project-todos/use-today-tasks.ts', 'home-tasks'],
        ['app/src/features/notes/NotePasswordForm.vue', 'notes.editor'],
        ['app/src/features/notes/MarkdownEditor.vue', 'notes.editor'],
        ['app/src/features/fantasy-assistant/characters/CharacterProfileCard.vue', 'fantasy.characters'],
        ['app/src/features/fantasy-assistant/characters/CharacterMetricReading.vue', 'fantasy.characters'],
        ['.dev/tests/reminders.spec.ts', 'reminders'],
        ['app/src/features/agent/ComposerChoices.vue', 'agent.composer'],
        ['.dev/tests/note-catalog.spec.ts', 'notes'],
        ['.dev/playwright/playwright.notes.config.ts', 'notes'],
        ['.dev/tests/habit-contract.spec.ts', 'habits'],
    ]) {
        const plan = selectChecks([path])
        assert.deepEqual(plan.web, [module], path)
        assert.equal(plan.source, true, path)
        assert.equal(plan.server || plan.windows || plan.package, false, path)
    }
})

test('expands shared task and note data to the consumers and both sides of the API', () => {
    const plans = selectChecks(['app/src/features/project-todos/habits/habit-plan.ts'])
    assert.deepEqual(plans.web, ['calendar', 'habits', 'reminders'])
    assert.ok(plans.server && plans.windows)
    assert.deepEqual(selectChecks(['app/src/features/project-todos/habits/plan-note.ts']).web, ['habits', 'notes'])
    assert.deepEqual(selectChecks(['app/src/features/project-todos/habits/PlanEditor.vue']).web, ['habits', 'notes'])
    for (const file of ['habit-tools', 'plan-template']) {
        const creation = selectChecks(['app/src/features/project-todos/habits/' + file + '.ts'])
        assert.ok(creation.windows)
        assert.deepEqual(creation.web, ['agent.assistant', 'habits', 'notes', 'reminders'])
    }
    const habitTools = selectChecks(['app/src/features/project-todos/habits/habit-queries.ts'])
    assert.deepEqual(habitTools.web, ['agent.assistant', 'habits'])
    for (const [entry, module] of [
        ['reminders/reminder-tools', 'reminders'],
        ['workbench/bookmark-tools', 'bookmarks'],
    ]) {
        const plan = selectChecks(['app/src/features/' + entry + '.ts'])
        assert.ok(plan.windows && plan.web.includes('agent.assistant') && plan.web.includes(module))
    }
    const noteTools = selectChecks(['app/src/features/notes/note-tools.ts'])
    const noteReads = selectChecks(['.dev/tests/fixtures/desktop-notes.ts'])
    assert.deepEqual(noteReads.web, ['account.sync', 'agent.assistant', 'notes.sync'])
    const checkIns = selectChecks(['.dev/tests/fixtures/desktop-habits.ts'])
    assert.deepEqual(checkIns.web, ['account.sync', 'agent.assistant', 'habits'])
    assert.ok(checkIns.logic.includes('habits.sync'))
    assert.ok(noteTools.windows && noteTools.web.includes('agent.assistant') && noteTools.web.includes('notes.sync'))
    const queries = selectChecks(['app/src/features/project-todos/todo-queries.ts'])
    assert.deepEqual(queries.web, ['agent.assistant', 'home-tasks', 'todos'])
    for (const path of [
        'app/src/features/project-todos/todo-actions.ts',
        'app/src/contracts/workbench-tools.ts',
        'app/src/features/agent/WorkbenchReview.vue',
    ]) {
        const tools = selectChecks([path])
        assert.ok(tools.web.includes('agent.assistant') && tools.web.includes('todos'))
        assert.ok(tools.logic.includes('todos'))
    }
    assert.deepEqual(queries.logic, ['calendar.dates', 'todos'])
    const contract = selectChecks(['server/tests/fixtures/project-todo-commands.json'])
    assert.deepEqual(contract.web, ['calendar', 'home-tasks', 'todos'])
    assert.equal(contract.server, true)
    assert.equal(contract.windows, false)

    const dates = selectChecks(['app/src/shared/calendar-date.ts'])
    assert.deepEqual(dates.logic, ['calendar.dates', 'habits.sync', 'reminders', 'todos'])
    assert.ok(dates.server && dates.windows)
    for (const consumer of ['agent.assistant', 'calendar', 'habits', 'home-tasks', 'reminders', 'todos', 'todo-agenda'])
        assert.ok(dates.web.includes(consumer), consumer)
    for (const path of ['.dev/tests/task-dates.spec.ts', '.dev/playwright/playwright.dates.config.ts']) {
        const dateTests = selectChecks([path])
        assert.deepEqual(dateTests.web, ['calendar', 'habits', 'home-tasks', 'reminders', 'todo-agenda', 'todos'], path)
        assert.equal(dateTests.source, true, path)
        assert.equal(dateTests.server || dateTests.windows, false, path)
    }
    for (const [file, modules] of [
        ['task-planning.ts', ['calendar', 'habits', 'home-tasks', 'todo-agenda', 'todos']],
        ['local-todo-storage.ts', ['calendar', 'habits', 'home-tasks', 'todos']],
    ]) {
        const path = `app/src/features/project-todos/${file}`
        const shared = selectChecks([path])
        assert.deepEqual(shared.web, modules, path)
        assert.equal(shared.source, true, path)
        assert.equal(shared.server || shared.windows, false, path)
    }

    for (const file of ['desktop-board.ts', 'local-project-todos.ts']) {
        const shared = selectChecks([`app/src/features/project-todos/${file}`])
        for (const consumer of ['account.sync', 'agent.assistant', 'reminders', 'todos.archive'])
            assert.ok(shared.web.includes(consumer), file)
        assert.ok(shared.windows && shared.logic.includes('todos'), file)
    }
    assert.deepEqual(selectChecks(['.dev/tests/workbench-home.spec.ts']).web, ['home'])
    assert.deepEqual(selectChecks(['.dev/tests/home-notes.spec.ts']).web, ['home-notes'])
    assert.deepEqual(selectChecks(['.dev/tests/home-sync.spec.ts']).web, ['account.service'])
    assert.deepEqual(selectChecks(['.dev/tests/bookmarks.spec.ts']).web, ['bookmarks'])
    assert.ok(moduleById.get('notes.sync').consumers.includes('account.service'))
    const data = selectChecks(['app/src/features/project-todos/WorkspaceSettings.vue'])
    assert.deepEqual(data.web, ['account', 'bookmarks', 'habits', 'notes', 'todos'])
    const transfer = selectChecks(['app/src/contracts/todo-exchange.ts'])
    assert.equal(transfer.server, true)
    assert.deepEqual(transfer.web, ['calendar', 'home-tasks', 'todos'])
    for (const file of ['transfer', 'project-todos-sync']) {
        const sync = selectChecks(['app/src/features/project-todos/' + file + '.ts'])
        assert.ok(sync.logic.includes('todos') && sync.web.includes('account') && sync.windows && sync.server)
    }
    const agenda = selectChecks(['app/src/features/project-todos/TaskAgenda.vue'])
    assert.deepEqual(agenda.web, ['home-tasks', 'todo-agenda'])
    assert.equal(agenda.source, true)
    assert.equal(agenda.server || agenda.windows || agenda.package, false)
    assert.deepEqual(selectChecks(['app/src/features/project-todos/TodoCardGrid.vue']).web, ['todo-agenda'])
    assert.deepEqual(selectChecks(['app/src/features/project-todos/AgendaSectionIcon.vue']).web, ['todo-agenda'])
    for (const sharedForm of ['TodoEditorDialog.vue']) {
        assert.deepEqual(selectChecks([`app/src/features/project-todos/${sharedForm}`]).web, [
            'calendar',
            'home-tasks',
            'todos',
        ])
    }

    assert.deepEqual(selectChecks(['app/src/features/notes/note-protection.ts']).web, ['home-notes', 'notes'])
    assert.deepEqual(selectChecks(['app/src/features/notes/note-encryption.ts']).web, ['home-notes', 'notes'])
    for (const file of ['NotesLibrary.vue', 'NotesOutline.vue'])
        assert.deepEqual(selectChecks(['app/src/features/notes/' + file]).web, [
            'home-notes',
            'notes.editor',
            'notes.tree',
        ])
    const notes = selectChecks(['app/src/features/notes/notes-data.ts', 'app/src/contracts/notes.ts'])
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
        ['server/src/modules/notes/recovery.ts', ['home-notes', 'notes']],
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
        'app/src/contracts/habits.ts',
        'server/src/modules/habits/routes.ts',
        'server/src/modules/habits/schema.ts',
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
    assert.deepEqual(selectChecks(['app/src/features/project-todos/habits/HabitPlanner.vue']).web, [
        'habits',
        'home.shortcuts',
    ])
    assert.deepEqual(selectChecks(['app/src/features/fantasy-assistant/tools/ToolDirectory.vue']).web, [
        'fantasy.navigation',
        'fantasy.resources',
        'home.shortcuts',
    ])
    for (const file of ['WorkbenchDashboard.vue', 'dashboard.css', 'home.ts']) {
        assert.deepEqual(selectChecks(['app/src/features/workbench/' + file]).web, [
            'bookmarks',
            'home',
            'home-notes',
            'home-tasks',
            'shell',
        ])
    }
    assert.deepEqual(selectChecks(['app/src/features/workbench/useQuickComposer.ts']).web, [
        'agent.assistant',
        'home.composer',
    ])
    assert.deepEqual(selectChecks(['app/src/features/workbench/QuickInputDialog.vue']).web, ['home.composer', 'shell'])
    for (const [path, modules] of [
        ['app/src/features/account/AccountDialogs.vue', ['account']],
        ['app/src/features/account/admin/AdminPanel.vue', ['admin']],
        ['app/src/features/account/admin/AdminOverview.vue', ['admin']],
        ['app/src/features/account/admin/ServiceActivity.vue', ['admin']],
        ['app/src/features/account/admin/AdminRecords.vue', ['admin']],
        ['app/src/features/account/admin/admin-api.ts', ['admin']],
        ['app/src/features/account/ServiceSettings.vue', ['account', 'settings']],
        ['app/src/features/settings/SettingsPage.vue', ['settings', 'settings.pet']],
        ['app/src/features/settings/SearchEngineSettings.vue', ['home', 'settings']],
        ['app/src/features/settings/LanguageSettings.vue', ['localization', 'settings']],
        ['app/src/features/components/catalog.ts', ['components']],
        [
            'app/src/features/agent/ClientAccess.vue',
            ['agent.assistant', 'agent.chat', 'agent.extensions', 'agent.project'],
        ],
        [
            'app/src/features/agent/ExtensionDialog.vue',
            ['agent.assistant', 'agent.chat', 'agent.extensions', 'agent.project'],
        ],
        ['app/src/features/agent/MemoryDialog.vue', ['agent.assistant', 'agent.chat', 'agent.memory', 'agent.project']],
        ['app/src/features/agent/AgentPage.vue', ['agent']],
        ['app/src/features/agent/AgentShortcuts.vue', ['agent.sidebar', 'shell']],
        ['app/src/features/agent/workspace-icons.ts', ['agent.sidebar', 'shell']],
        ['app/src/features/agent/sidebar-actions.css', ['agent.sidebar', 'shell']],
        ['app/src/features/agent/ComposerChoices.vue', ['agent.composer']],
        [
            'app/src/features/agent/project-engines.ts',
            ['agent.assistant', 'agent.chat', 'agent.engine', 'agent.project'],
        ],
        ['app/src/features/agent/ProjectComposer.vue', ['agent.composer']],
        ['app/src/features/agent/ProjectReading.vue', ['agent.project']],
        ['app/src/features/agent/ProjectReview.vue', ['agent.project']],
        ['app/src/features/agent/project-work.ts', ['agent.project', 'agent.sidebar', 'shell']],
        ['app/src/features/agent/project-files.ts', ['agent.project']],
        ['app/src/features/agent/chat.ts', ['agent']],
        ['app/src/features/agent/ChatPanel.vue', ['agent.chat']],
        ['app/src/features/agent/ReplyProgress.vue', ['agent.chat', 'agent.project']],
        ['app/src/features/agent/ChatLibrary.vue', ['agent.history']],
        ['app/src/features/agent/ChatAttachments.vue', ['agent.chat', 'agent.composer']],
        ['app/src/features/agent/AgentSectionActions.vue', ['agent.sidebar', 'shell']],
        ['app/src/features/agent/SessionLinks.vue', ['agent.sidebar', 'shell']],
        ['app/src/features/agent/ChatSessionLinks.vue', ['agent.sidebar', 'shell']],
        ['app/src/features/agent/ProjectSessionLinks.vue', ['agent.sidebar', 'shell']],
        ['app/src/features/workbench/QuickComposer.vue', ['agent.assistant', 'home.composer', 'settings.pet']],
        ['app/src/features/notes/NotesPage.vue', ['notes', 'settings.pet']],
        ['app/src/shared/chat/ChatComposer.vue', ['settings.pet', 'shared.chat']],
        ['app/src/shared/markdown/MarkdownDocument.vue', ['agent', 'habits', 'notes']],
        ['app/src/shared/markdown/markdown.css', ['agent', 'habits', 'notes']],
        ['app/src/shared/markdown/highlighting.ts', ['agent', 'habits', 'notes']],
        ['app/src/features/agent/ProviderPanel.vue', ['agent.provider']],
        [
            'app/src/features/agent/provider-settings.ts',
            ['agent.chat', 'agent.composer', 'agent.project', 'agent.provider'],
        ],
        ['.dev/tests/agent.spec.ts', ['agent']],
        ['app/src/localization/messages/component-previews/en-US.json', ['components']],
        ['app/src/localization/messages/agent/en-US.json', ['agent']],
        ['app/src/localization/messages/admin/en-US.json', ['admin']],
        [
            'app/src/localization/pagination.ts',
            [
                'admin',
                'components',
                'fantasy.earnings',
                'fantasy.economy',
                'fantasy.goals',
                'fantasy.resources',
                'todos.archive',
            ],
        ],
        ['.dev/tests/account.spec.ts', ['account', 'admin', 'settings']],
    ]) {
        const plan = selectChecks([path])
        assert.deepEqual(plan.web, modules, path)
        assert.equal(plan.source, true, path)
        assert.equal(plan.server || plan.windows || plan.package, false, path)
    }

    for (const path of [
        'app/src/features/agent/project-directory.ts',
        'app/src/contracts/agent-engine.ts',
        'app/src/desktop/agent-engine.ts',
        'app/src/contracts/agent-provider.ts',
        'app/src/contracts/agent-chat.ts',
        'app/src/contracts/agent-projects.ts',
        'app/src/desktop/agent-projects.ts',
        'app/src-tauri/src/agent/projects.rs',
        'app/src-tauri/src/agent/projects/inspection.rs',
        'app/src-tauri/src/agent/projects/tests.rs',
        'app/src-tauri/src/agent/projects/work/permissions.rs',
        'app/src-tauri/src/agent/projects/work/history.rs',
        'app/src-tauri/src/agent/projects/work/queue.rs',
        'app/src-tauri/src/agent/projects/work/overview.rs',
        'app/src-tauri/src/agent/projects/work/runner.rs',
        'app/src-tauri/src/agent/projects/work/runner/native.rs',
        'app/src-tauri/src/agent/projects/work/tests/native.rs',
        'app/src-tauri/src/agent/projects/work/tests/native/restart.rs',
        'app/src-tauri/src/agent/projects/work/runner/relay.rs',
        'app/src-tauri/src/agent/projects/work/runner/relay/http.rs',
        'app/src-tauri/src/agent/projects/work/runner/relay/mcp.rs',
        'app/src-tauri/src/agent.rs',
        'app/src-tauri/src/agent/opencode.rs',
        'app/src-tauri/src/agent/opencode/install.rs',
        'app/src-tauri/src/agent/opencode/server.rs',
        'app/src/desktop/agent-chat.ts',
        'app/src-tauri/src/agent/chat.rs',
        'app/src-tauri/src/agent/chat/tests.rs',
        'app/src-tauri/src/agent/chat/history.rs',
        'app/src-tauri/src/agent/chat/attachments.rs',
        'app/src/desktop/agent-provider.ts',
        'app/src-tauri/src/agent/provider/store.rs',
        'app/src-tauri/src/agent/provider/connection.rs',
        'app/src-tauri/src/agent/key-dialog.rc',
        'app/src-tauri/src/agent/windows.rs',
        'app/src-tauri/src/agent/probe.rs',
    ]) {
        const plan = selectChecks([path])
        assert.deepEqual(plan.web, ['agent'], path)
        assert.equal(plan.windows, true, path)
        assert.equal(plan.server, false, path)
    }

    for (const path of [
        'app/src-tauri/src/agent/projects/work/execution.rs',
        'app/src-tauri/src/agent/projects/work/background.rs',
        'app/src-tauri/src/agent/projects/work/handoff/member.rs',
        'app/src-tauri/src/agent/projects/work/tests/teams/execution.rs',
        'app/src-tauri/src/agent/projects/work/worktrees.rs',
        'app/src-tauri/src/agent/projects/work/worktrees/cleanup.rs',
        'app/src-tauri/src/agent/projects/work/tests/teams/worktrees.rs',
    ]) {
        const plan = selectChecks([path])
        assert.deepEqual(
            plan.web,
            ['agent.permission', 'agent.project', 'agent.provider', 'agent.sidebar', 'agent.teams'],
            path,
        )
        assert.equal(plan.windows, true, path)
        assert.equal(plan.server, false, path)
    }

    for (const path of ['app/src-tauri/src/agent/chat/shared.rs', 'app/src-tauri/src/agent/chat/tests/plain.rs']) {
        const plan = selectChecks([path])
        assert.deepEqual(plan.web, ['agent.assistant', 'agent.chat'], path)
        assert.equal(plan.windows, true, path)
        assert.equal(plan.server, false, path)
    }

    for (const path of ['server/src/modules/admin/overview.ts', 'server/src/platform/activity.ts']) {
        const plan = selectChecks([path])
        assert.deepEqual(plan.web, ['account', 'admin'])
        assert.equal(plan.server, true)
    }
    assert.deepEqual(selectChecks(['app/src/shared/PinField.vue']).web, ['agent.provider', 'notes.editor'])
    const cloud = selectChecks(['app/src-tauri/src/agent/provider/cloud.rs'])
    assert.deepEqual(cloud.web, ['agent'])
    assert.equal(cloud.windows && cloud.server, true)
    const adminApi = selectChecks(['server/src/modules/admin/routes.ts'])
    assert.deepEqual(adminApi.web, ['account', 'admin'])
    assert.equal(adminApi.server, true)
    const adminTests = selectChecks(['server/tests/admin.test.mjs'])
    assert.deepEqual(adminTests.web, [])
    assert.equal(adminTests.server, true)
    for (const path of [
        'app/src/app/pages.ts',
        'app/src/ui/index.ts',
        'app/src/ui/TrendChart.vue',
        'app/src/features/account/account.ts',
        'app/src/features/account/session.ts',
        'app/src/localization/index.ts',
        '.dev/tests/localization.spec.ts',
    ]) {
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
    const fantasy = 'workbench.spec.ts fantasy navigation @fantasy.navigation @fantasy @shell'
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
    assert.equal(
        matches('fantasy.navigation', fantasy) && matches('fantasy', fantasy) && matches('shell', fantasy),
        true,
    )
})

test('docs and infrastructure select different gates and unknown paths fall back safely', () => {
    const docs = selectChecks(['docs/modules/README.md', 'AGENTS.md', 'server/README.md'])
    assert.deepEqual(docs.web, [])
    assert.equal(docs.source || docs.server || docs.windows || docs.package, false)

    const native = selectChecks(['app/src-tauri/src/main.rs', 'app/src/ui/Button.vue'])
    assert.equal(native.web, 'full')
    assert.equal(native.windows, true)
    assert.equal(native.server, false)

    for (const path of [
        'app/src/shared/workspace.ts',
        'app/src/desktop/workspace.ts',
        'app/src-tauri/src/workspace/board.rs',
    ]) {
        const plan = selectChecks([path])
        assert.equal(plan.web, 'full')
        assert.equal(plan.windows && !plan.reasons[0].unknown, true)
    }
    const reminderMaps = selectChecks(['app/src/features/fantasy-assistant/recognition/fengyao-maps.json'])
    assert.deepEqual(reminderMaps.web, ['fantasy'])
    assert.equal(reminderMaps.windows, true)
    const ocrWorker = selectChecks(['app/tools/chat-ocr/resources.json', 'app/tools/chat-ocr/check-resources.mjs'])
    assert.equal(ocrWorker.windows, true)
    assert.equal(ocrWorker.server, false)

    for (const path of [
        '.github/workflows/verify.yml',
        '.dev/scripts/typecheck.mjs',
        '.dev/scripts/frontend-build.mjs',
        '.dev/scripts/test.mjs',
        '.dev/scripts/test-scopes.mjs',
        '.dev/tests/verify.test.mjs',
        '.dev/scripts/module-catalog.mjs',
        '.dev/scripts/module-info.mjs',
    ]) {
        const infrastructure = selectChecks([path])
        assert.ok(!infrastructure.reasons[0].unknown, path)
        assert.equal(infrastructure.web, 'full', path)
        assert.equal(infrastructure.server && infrastructure.windows, true, path)
    }

    for (const path of [
        'server/src/security.ts',
        'server/src/modules/account/access.ts',
        'server/src/modules/admin/credentials.ts',
        'server/migrations/012_example.sql',
    ]) {
        const shared = selectChecks([path])
        assert.equal(shared.web, 'full', path)
        assert.equal(shared.server, true, path)
    }
    for (const file of ['catalog', 'preferences', 'colors', 'art', 'appearance']) {
        assert.equal(selectChecks([`app/src/features/settings/theme-${file}.ts`]).web, 'full')
    }
    const tabs = selectChecks(['app/src/ui/Tabs.vue'])
    assert.equal(tabs.web, 'full')
    assert.equal(tabs.package, false)

    assert.deepEqual(moduleById.get('server.api').paths, ['server/src/', 'server/migrations/'])
    for (const path of [
        'unclassified.txt',
        'app/src/features/new-page/App.vue',
        'app/src/shared/unknown.ts',
        'app/src/new.ts',
    ]) {
        const unknown = selectChecks([path], ['agent.composer'], ['ui'])
        assert.equal(unknown.web, 'full', path)
        assert.ok(unknown.server && unknown.windows && unknown.reasons[0].unknown, path)
    }
})

test('test selectors match whole module tags and include the API isolation check', () => {
    const home = new RegExp(playwrightGrep(['home']))
    assert.match('workbench-home.spec.ts home layout @home', home)
    assert.doesNotMatch('task-dates.spec.ts today choices @home-tasks', home)
    assert.doesNotMatch('bookmarks.spec.ts bookmark layout @bookmarks', home)
    const calendar = new RegExp(playwrightGrep(['calendar']))
    assert.match('calendar.spec.ts renders day cells', calendar)
    assert.match('task-dates.spec.ts calendar grid dates @calendar', calendar)
    assert.doesNotMatch('task-dates.spec.ts today classification @todos @home-tasks', calendar)
    const todos = new RegExp(playwrightGrep(['todos']))
    assert.match('task-dates.spec.ts task planning @todos', todos)
    assert.doesNotMatch('task-dates.spec.ts calendar grid dates @calendar', todos)
    assert.match(
        'task-dates.spec.ts today classification @todos @home-tasks',
        new RegExp(playwrightGrep(['home-tasks'])),
    )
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
    const notesPreview = 'home-notes.spec.ts recent notes @home @home-notes'
    assert.match(todayPreview, homeTasks)
    assert.doesNotMatch(notesPreview, homeTasks)
    assert.match(notesPreview, homeNotes)
    assert.doesNotMatch(todayPreview, homeNotes)
    assert.doesNotMatch('notes.spec.ts opens the editor', homeNotes)
    assert.match('test-environment.spec.ts isolates API', calendar)
    assert.throws(() => playwrightGrep(['calender']), /未知模块/)
    const composer = new RegExp(playwrightGrep(['agent.composer']))
    assert.match('agent.spec.ts model picker @agent.composer', composer)
    assert.doesNotMatch('agent.spec.ts model picker @agentXcomposer', composer)
    assert.match('test-environment.spec.ts isolates API', composer)
})

test('explicit module selection adds coverage and cannot reduce Git-derived checks', () => {
    const scoped = selectChecks(['app/src/features/agent/ComposerChoices.vue'], ['agent.composer'], ['ui'])
    assert.deepEqual(scoped.web, ['agent.composer'])
    assert.equal(scoped.source, true)
    assert.equal(scoped.windows || scoped.server, false)

    const unknown = selectChecks(['unclassified.ts'], ['agent.composer'])
    assert.equal(unknown.web, 'full')
    assert.equal(unknown.server && unknown.windows, true)

    const server = selectChecks([], ['server.api'])
    assert.deepEqual(server.web, [])
    assert.equal(server.server, true)
    assert.equal(scoped.level, 'L1')
    assert.equal(server.level, 'L4')
    assert.equal(selectChecks(['docs/modules/README.md']).level, 'L0')
})

test('the six levels reflect actual files, deployment risks and additive task choices', () => {
    const ui = (paths) => selectChecks(paths, [], ['ui'])
    assert.equal(ui(['docs/standards/review.md']).level, 'L0')
    assert.equal(ui(['app/src/features/agent/workspace-layout.css']).level, 'L1')
    assert.equal(ui(['app/src/features/agent/chat.ts']).level, 'L4')
    assert.equal(selectChecks([], ['agent.composer'], ['ui', 'fix']).level, 'L2')
    assert.equal(ui(['app/src/shared/markdown/render.ts']).level, 'L3')
    assert.equal(ui(['app/src/features/notes/notes-storage.ts']).level, 'L4')
    assert.equal(ui(['app/src/contracts/project-todos.ts']).server, true)
    assert.equal(ui(['app/src-tauri/src/agent/projects/work/permissions.rs']).windows, true)
    assert.equal(ui(['app/src/ui/index.ts']).level, 'L5')
    assert.equal(ui(['server/migrations/001_example.sql']).server, true)
    assert.equal(selectChecks([], ['agent.composer'], ['api', 'ui']).server, true)
    assert.equal(selectChecks([], [], ['native']).windows, true)
    assert.throws(() => selectChecks([], ['agent.missing']), /未知模块/)
    assert.throws(() => selectChecks([], [], ['unlisted']), /未知任务/)
    assert.throws(() => playwrightGrep(['server.api']), /系统验证/)
    for (const task of ['release', 'core']) {
        const plan = selectChecks([], [], [task])
        assert.equal(plan.level, 'L5')
        assert.ok(plan.windows && plan.server && plan.web === 'full')
    }
})

test('direct scenario selection, consumers and the parent suite stay reachable', () => {
    for (const file of [
        'economy/WarehousePage.vue',
        'economy/WarehouseEditor.vue',
        'characters/CharacterAssetEditor.vue',
        'characters/CharacterAssetStats.vue',
        'characters/asset-editor.css',
    ]) {
        assert.deepEqual(selectChecks(['app/src/features/fantasy-assistant/' + file]).web, [
            'fantasy.characters',
            'fantasy.economy',
            'fantasy.ocr',
        ])
    }
    assert.ok(selectChecks(['app/src-tauri/src/characters/warehouse.rs']).windows)
    for (const file of [
        'CharacterHistory.vue',
        'CharacterHistoryAsset.vue',
        'CharacterGearDetails.vue',
        'growth-history.ts',
        'gear-properties.ts',
        'asset-readouts.ts',
        'game-icons.ts',
    ]) {
        assert.deepEqual(
            selectChecks(['app/src/features/fantasy-assistant/characters/' + file]).web,
            ['fantasy.characters', 'fantasy.economy', 'fantasy.goals', 'fantasy.overview'],
            file,
        )
    }
    for (const [path, id] of [
        ['app/src/features/project-todos/TodoArchiveDetail.vue', 'todos.archive'],
        ['.dev/tests/todo-archive.spec.ts', 'todos.archive'],
        ['app/src/features/fantasy-assistant/tools/CalendarPage.vue', 'fantasy.calendar'],
        ['app/src/features/fantasy-assistant/tools/GrowthPlan.vue', 'fantasy.growth'],
        ['app/src/features/settings/AppearanceDialog.vue', 'settings.appearance'],
        ['app/src/features/agent/workspace-layout.css', 'agent.layout'],
    ]) {
        assert.deepEqual(selectChecks([path]).web, [id], path)
        assert.match('mixed.spec.ts scenario @' + id, new RegExp(playwrightGrep([moduleById.get(id).parent])))
    }
    const reminder = selectChecks(['app/src/features/reminders/ReminderPage.vue'])
    assert.deepEqual(reminder.reasons[0].modules, ['reminders'])
    for (const id of [
        'reminders',
        'fantasy.alarm',
        'calendar',
        'home-tasks',
        'habits',
        'todos.editor',
        'settings.pet',
        'account.sync',
    ]) {
        assert.ok(reminder.web.includes(id))
    }
    assert.equal(selectChecks(['app/src/desktop/reminders.ts']).windows, true)
    const zoom = selectChecks(['app/src/desktop/window-zoom.ts'])
    assert.deepEqual(zoom.web, ['settings.zoom', 'shell'])
    assert.equal(zoom.windows, true)
    assert.deepEqual(zoom.reasons[0].modules, ['settings.zoom'])
    assert.match('window-zoom.spec.ts scenario @settings.zoom', new RegExp(playwrightGrep(['settings'])))
    assert.equal(selectChecks(['app/src/contracts/reminders.ts']).server, true)
    const workbench = selectChecks(['app/src/features/workbench/workbench-sync.ts'])
    assert.deepEqual(workbench.reasons[0].modules, ['home.shortcuts.sync', 'bookmarks.sync'])
    assert.deepEqual(workbench.web, [
        'account.sync',
        'agent.assistant',
        'bookmarks',
        'home.composer',
        'home.shortcuts.sync',
        'shell',
    ])
    assert.equal(workbench.windows, true)
    assert.equal(workbench.server, true)
    for (const path of [
        'app/src/contracts/home-shortcuts.ts',
        'server/src/modules/home-shortcuts/routes.ts',
        'server/migrations/021_workbench_preferences.sql',
    ]) {
        const plan = selectChecks([path])
        assert.deepEqual(plan.web, ['account.sync', 'home.shortcuts.sync'])
        assert.equal(plan.server, true)
        assert.equal(plan.windows, true)
        assert.equal(plan.level, 'L4')
    }
    assert.deepEqual(selectChecks(['app/src/features/fantasy-assistant/tools/alarms.ts']).web, [
        'fantasy.alarm',
        'fantasy.backup',
        'fantasy.calendar',
        'fantasy.recognition',
    ])
    assert.deepEqual(selectChecks(['.dev/tests/workbench.spec.ts']).web, ['shell'])
    assert.deepEqual(selectChecks(['.dev/tests/components.spec.ts']).web, ['components'])
    assert.deepEqual(selectChecks(['.dev/tests/fantasy-tools.spec.ts']).web, ['fantasy.tools'])
    assert.deepEqual(selectChecks(['app/src/features/fantasy-assistant/tools/ToolSection.vue']).web, [
        'fantasy.recognition',
        'fantasy.tools',
    ])
    assert.equal(selectChecks(['app/src/features/workbench/use-bookmarks.ts'], [], ['ui']).level, 'L4')
    assert.equal(selectChecks(['app/src/features/project-todos/habits/local-habits.ts'], [], ['ui']).level, 'L4')
    assert.deepEqual(selectChecks(['app/src/features/agent/ComposerChoices.vue'], ['home.composer']).web, [
        'agent.composer',
        'home.composer',
    ])
    assert.deepEqual(selectChecks(['app/src/features/agent/ComposerChoices.vue'], ['shared.markdown']).web, [
        'agent',
        'agent.composer',
        'habits',
        'notes',
    ])
})

test('the first rule explains isolated display checks and delivery keeps its platform and consumers', () => {
    const card = 'app/src/features/reminders/ReminderCard.vue'
    const cover = 'app/src/features/workbench/NoteCover.vue'
    const display = selectChecks([card, cover, card], [], ['ui'])
    assert.deepEqual(display.web, ['home-notes.display', 'reminders.card'])
    assert.equal(display.windows || display.server, false)
    assert.equal(display.reasons.length, 2)
    assert.match(display.reasons[0].rule, /Card/)
    assert.equal(display.reasons[1].rule, '模块路径 ' + cover)
    assert.deepEqual(selectChecks(['app/src/features/workbench/RecentNotes.vue']).web, ['home-notes.display'])
    assert.deepEqual(selectChecks(['app/src/features/reminders/ReminderSymbol.vue']).web, ['reminders.card'])
    for (const path of [
        'app/src/features/reminders/schedule.ts',
        'app/src/features/reminders/reminders.ts',
        'app/src/app/reminder-notices.ts',
        'app/src/app/reminder-sources.ts',
        'app/src-tauri/src/notification.rs',
        'app/src/desktop/reminders.ts',
    ]) {
        const plan = selectChecks([path, cover])
        assert.equal(plan.windows, true, path)
        assert.deepEqual(
            plan.web,
            [
                'account.sync',
                'calendar',
                'fantasy.alarm',
                'habits',
                'home-notes.display',
                'home-tasks',
                'reminders',
                'settings.pet',
                'todos.editor',
            ],
            path,
        )
    }
})

test('type caches isolate workbench settings, compiler versions and dependency updates', () => {
    const caches = (changed) =>
        typeChecks(true, (path) => (path === changed ? 'changed' : 'original')).map((item) => item.cache)
    const [app, tests] = caches()
    assert.notEqual(app, tests)
    assert.equal(caches('.dev/tests/tsconfig.workbench.json')[0], app)
    assert.notEqual(caches('.dev/tests/tsconfig.workbench.json')[1], tests)
    for (const file of [
        'app/tsconfig.json',
        'package-lock.json',
        'node_modules/typescript/package.json',
        'node_modules/vue-tsc/package.json',
    ]) {
        const [nextApp, nextTests] = caches(file)
        assert.notEqual(nextApp, app)
        assert.notEqual(nextTests, tests)
    }
    for (const job of typeChecks(false)) {
        assert.equal(job.cache, undefined)
        assert.ok(!job.args.includes('--incremental'))
    }
})

test('the formal frontend build is reused only on request with identical inputs and an untouched dist', () => {
    const create = () => {
        const files = new Map(
            [
                'app/index.html',
                'app/pet.html',
                'app/src/main.ts',
                'app/src/app/App.vue',
                'app/public/game/a.png',
                'app/vite.config.ts',
                'app/tsconfig.json',
                'package.json',
                'package-lock.json',
                'app/.env.example',
                'app/dist/index.html',
                'app/dist/pet.html',
                'app/dist/assets/app.js',
                ...['vite', '@vitejs/plugin-vue', 'vue', 'typescript', 'vue-tsc'].map(
                    (name) => 'node_modules/' + name + '/package.json',
                ),
            ].map((path) => [path, path]),
        )
        const directories = new Set([
            'app/src',
            'app/src/app',
            'app/public',
            'app/public/game',
            'app/dist',
            'app/dist/assets',
        ])
        const inside = (path, name) =>
            name.startsWith(path === '.' ? '' : path + '/') &&
            !name.slice(path === '.' ? 0 : path.length + 1).includes('/')
        const output = { size: 10, mtimeMs: 20 }
        return {
            files,
            output,
            exists: (path) => files.has(path) || directories.has(path),
            isDirectory: (path) => directories.has(path),
            list: (path) =>
                [...files.keys(), ...directories]
                    .filter((name) => inside(path, name))
                    .map((name) => name.slice(path === '.' ? 0 : path.length + 1)),
            read: (path) => files.get(path),
            stat: () => output,
            write: (path, value) => files.set(path, value),
        }
    }
    const request = { AYE_REUSE_FRONTEND: '1' }
    const build = (io) => {
        record(io, request)
        return reusable(io, request)
    }
    const first = create()
    const original = fingerprint(first)
    assert.equal(fingerprint(first), original)
    assert.equal(reusable(first, request), '', 'nothing is recorded before a successful build')

    assert.ok(build(first), 'a recorded build can be reused on request')
    assert.equal(reusable(first, {}), '', 'standalone desktop builds keep full checks')
    assert.equal(
        reusable(first, { ...request, VITE_AYE_SERVICE_ORIGIN: 'https://example.test' }),
        '',
        'build-time environment',
    )
    assert.equal(reusable(first, request, 'v1'), '', 'toolchain')

    for (const path of [
        'app/src/main.ts',
        'app/src/app/App.vue',
        'app/public/game/a.png',
        'package-lock.json',
        'node_modules/vite/package.json',
    ]) {
        const io = create()
        assert.ok(build(io), path)
        io.files.set(path, 'changed ' + path)
        assert.equal(reusable(io, request), '', path)
    }
    const added = create()
    assert.ok(build(added))
    added.files.set('app/src/app/New.vue', 'new')
    assert.equal(reusable(added, request), '', 'new files')
    const envFile = create()
    assert.ok(build(envFile))
    envFile.files.set('app/.env.production', 'VITE_AYE_SERVICE_ORIGIN=https://example.test')
    assert.equal(reusable(envFile, request), '', 'environment file')

    const rebuilt = create()
    assert.ok(build(rebuilt))
    rebuilt.output.mtimeMs += 1
    assert.equal(reusable(rebuilt, request), '', 'dist changed by another build')
    for (const path of ['app/dist/index.html', 'app/dist/pet.html', 'app/dist/assets/app.js']) {
        const io = create()
        assert.ok(build(io))
        io.files.set(path, path.toUpperCase())
        assert.equal(reusable(io, request), '', 'same-size change to ' + path)
        io.files.delete(path)
        assert.equal(reusable(io, request), '', 'missing ' + path)
    }
    const extra = create()
    assert.ok(build(extra))
    extra.files.set('app/dist/assets/stale.js', 'stale')
    assert.equal(reusable(extra, request), '', 'unexpected output')
    const unreadable = create()
    assert.ok(build(unreadable))
    const read = unreadable.read
    unreadable.read = (path) => {
        if (path === 'app/dist/assets/app.js') throw new Error('unavailable')
        return read(path)
    }
    assert.equal(reusable(unreadable, request), '', 'unreadable output')
    const corrupted = create()
    assert.ok(build(corrupted))
    corrupted.files.set('node_modules/.cache/aye/frontend-build.json', '{')
    assert.equal(reusable(corrupted, request), '', 'unreadable record')
})

test('CI job switches match the seven pull request situations', () => {
    const none = { frontend: false, browser: false, server: false, windows: false }
    const web = { ...none, frontend: true, browser: true }
    for (const [situation, paths, expected] of [
        ['纯文档', ['docs/modules/agent.md', 'AGENTS.md'], none],
        ['单一页面', ['app/src/features/agent/ComposerChoices.vue'], web],
        ['混合用例', ['.dev/tests/workbench-home.spec.ts', '.dev/tests/account.spec.ts'], web],
        ['跨端契约', ['app/src/contracts/habits.ts'], { ...web, server: true }],
        ['原生权限', ['app/src-tauri/src/agent/projects/work/permissions.rs'], { ...web, windows: true }],
        ['未知路径', ['app/src/features/new-page/App.vue'], { ...web, server: true, windows: true }],
        ['比较失败后的占位路径', ['无法确定的 Git 改动范围'], { ...web, server: true, windows: true }],
    ]) {
        const plan = selectChecks(paths, [], ['ui'])
        assert.deepEqual(jobOutputs(plan), expected, situation)
    }
    assert.equal(selectChecks(['docs/modules/agent.md'], [], ['ui']).level, 'L0')
})

test('the style check enforces editorconfig rules on text and leaves data files alone', () => {
    assert.deepEqual(styleProblems('const a = 1\n', 'a.ts'), [])
    assert.deepEqual(styleProblems('const a = 1\r\n', 'a.ts'), ['应使用 LF 换行'])
    assert.deepEqual(styleProblems('const a = 1  \n\tconst b = 2', 'a.vue'), [
        '行尾有多余空白',
        '文件末尾应有换行',
        '应使用空格缩进',
    ])
    assert.deepEqual(styleProblems('第一行  \n第二行\n', 'a.md'), [], 'Markdown 强制换行保留')
    assert.deepEqual(styleProblems('x \n', 'a.md'), ['行尾有多余空白'])
    assert.deepEqual(
        checkFiles(['package.json', 'app/src-tauri/models/ppocr_keys_v1.txt', 'app/public/missing.json']),
        [],
    )
    assert.match(checkFiles(['.dev/scripts/style-check.mjs', 'README.md']).join('\n'), /^$/)
    assert.equal(
        selectChecks([
            '.dev/scripts/style-check.mjs',
            '.dev/scripts/format.mjs',
            '.prettierrc.json',
            '.dev/hooks/pre-commit',
            '.editorconfig',
        ]).web,
        'full',
    )
})

test('the format check rewrites sources with Prettier and leaves ignored files alone', async () => {
    const file = '.dev/tests/format-probe-' + process.pid + '.ts'
    const probe = resolve(repositoryRoot, file)
    writeFileSync(probe, 'const answer={value:42}\nexport const x = "a"\n', { flag: 'wx' })
    try {
        assert.deepEqual(await unformatted([file]), [file])
        // 登记表、文档和服务端不在根格式化的范围内。
        const ignored = [
            '.dev/scripts/module-catalog.mjs',
            'README.md',
            'server/package.json',
            'docs/modules/catalog.md',
        ]
        assert.deepEqual(await unformatted([file, ...ignored], { write: true }), [file])
        assert.equal(readFileSync(probe, 'utf8'), "const answer = { value: 42 }\nexport const x = 'a'\n")
        assert.deepEqual(await unformatted([file]), [])
    } finally {
        rmSync(probe, { force: true })
    }
})

test('format hooks check only the staged text and rules, even for missing or partly edited files', async () => {
    const cwd = mkdtempSync(resolve(tmpdir(), 'aye format files-'))
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
    const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: 'pipe' })
    const write = (file, source) => writeFileSync(resolve(cwd, file), source)
    const good = "const value = 'abc'\n"
    const bad = 'const value = "abc"  \n'
    try {
        git('init', '--quiet')
        git('config', 'core.autocrlf', 'true')
        write('.prettierrc.json', readFileSync(resolve(repositoryRoot, '.prettierrc.json')))
        write('.prettierignore', 'ignore.ts\n')
        write('通过.ts', good)
        write('未通过.ts', bad)
        write('已移走.ts', bad)
        write('ignore.ts', 'const  n=1\n')
        git('add', '--all')
        const tree = git('write-tree')
        write('通过.ts', bad)
        write('未通过.ts', good)
        write('.prettierignore', '*.ts\n')
        write('.prettierrc.json', 'invalid')
        unlinkSync(resolve(cwd, '已移走.ts'))
        let snapshot
        await withFormatFiles(
            true,
            async (files, base) => {
                snapshot = base
                const expected = ['已移走.ts', '未通过.ts']
                assert.deepEqual(
                    checkFiles(files, base)
                        .map((line) => line.split('：')[0])
                        .sort(),
                    expected,
                )
                assert.deepEqual((await unformatted(files, { base })).sort(), expected)
            },
            { cwd, env },
        )
        assert.equal(existsSync(snapshot), false)
        assert.equal(git('write-tree'), tree)
        assert.equal(readFileSync(resolve(cwd, '通过.ts'), 'utf8'), bad)
        assert.equal(existsSync(resolve(cwd, '已移走.ts')), false)
    } finally {
        rmSync(cwd, { recursive: true, force: true })
    }
})

test('format reuse requires stable content, path, formatter and configuration', async () => {
    const temp = mkdtempSync(resolve(tmpdir(), 'aye-format-'))
    const path = resolve(temp, 'cache.json')
    const file = '.dev/tests/format-cache-' + process.pid + '.ts'
    const probe = resolve(repositoryRoot, file)
    const clean = "const value = 'abc'\n"
    const dirty = 'const value = "abc"\n'
    writeFileSync(probe, clean, { flag: 'wx' })
    try {
        const cold = formatCache(path)
        assert.deepEqual(await unformatted([file, 'server/package.json'], { cache: cold }), [])
        assert.equal(cold.hits, 0)
        cold.save()
        const saved = JSON.parse(readFileSync(path, 'utf8'))
        assert.deepEqual(saved, [cold.digest(file, clean)])
        assert.notEqual(saved[0], cold.digest('another.ts', clean))
        assert.equal(
            formatCache(path, () => {
                throw new Error('missing input')
            }),
            undefined,
        )
        for (const input of [
            '.prettierrc.json',
            '.prettierignore',
            'package-lock.json',
            '.dev/scripts/format.mjs',
            '.dev/scripts/style-check.mjs',
        ]) {
            const changed = formatCache(path, (name) =>
                name === input ? 'changed' : readFileSync(resolve(repositoryRoot, name)),
            )
            assert.notEqual(changed.digest(file, clean), saved[0], input)
        }
        const warm = formatCache(path)
        assert.deepEqual(await unformatted([file], { cache: warm }), [])
        assert.equal(warm.hits, 1)
        writeFileSync(probe, dirty)
        const edited = formatCache(path)
        assert.deepEqual(await unformatted([file], { cache: edited }), [file])
        assert.equal(readFileSync(probe, 'utf8'), dirty)
        assert.deepEqual(await unformatted([file], { cache: edited, write: true }), [file])
        assert.equal(edited.verified.size, 0, '重排后需要再检查一次')
        assert.deepEqual(await unformatted([file], { cache: edited }), [])
        assert.equal(readFileSync(probe, 'utf8'), clean)
        writeFileSync(path, '{')
        const corrupt = formatCache(path)
        assert.deepEqual(await unformatted([file], { cache: corrupt }), [])
        assert.equal(corrupt.hits, 0)
        corrupt.save()
        assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), saved)
    } finally {
        rmSync(probe, { force: true })
        rmSync(temp, { recursive: true, force: true })
    }
})

test('project hooks follow the current worktree and respect custom paths', () => {
    const cwd = mkdtempSync(resolve(tmpdir(), 'aye-hooks-'))
    // A pre-commit invocation can inherit the caller's index and Git directory.
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
    const options = { cwd, env, encoding: 'utf8' }
    const git = (...args) => execFileSync('git', args, options).trim()
    const install = () =>
        execFileSync(process.execPath, [resolve(repositoryRoot, '.dev/scripts/install-hooks.mjs')], options)
    try {
        git('init', '--quiet')
        git('config', '--local', 'extensions.worktreeConfig', 'true')
        git('config', '--local', 'core.hooksPath', '.githooks')
        install()
        assert.equal(git('config', '--get', 'core.hooksPath'), '.dev/hooks')
        assert.equal(git('config', '--local', '--get', 'core.hooksPath'), '.githooks')
        git('config', '--worktree', 'core.hooksPath', 'custom-hooks')
        install()
        assert.equal(git('config', '--get', 'core.hooksPath'), 'custom-hooks')
    } finally {
        rmSync(cwd, { recursive: true, force: true })
    }
})

test('development files stay outside the application and generated outputs stay local', () => {
    for (const file of [
        '.dev/hooks/pre-commit',
        '.dev/scripts/test.mjs',
        '.dev/playwright/playwright.config.ts',
        'app/index.html',
        'app/pet.html',
        'app/src-tauri/tauri.conf.json',
        'app/tools/chat-ocr/check-resources.mjs',
    ]) {
        assert.ok(existsSync(resolve(repositoryRoot, file)), file)
        assert.ok(!selectChecks([file]).reasons[0].unknown, file)
    }
    const outputs = [
        'app/dist/index.html',
        'app/dist-lib/style.css',
        'server/dist/main.js',
        '.dev/output/e2e/index.html',
        '.dev/output/tests/browser/results.json',
        'app/src-tauri/models/chat-ncnn/chat-ocr.exe',
    ]
    const ignored = execFileSync('git', ['check-ignore', '--no-index', '--', ...outputs], {
        cwd: repositoryRoot,
        encoding: 'utf8',
    })
    assert.deepEqual(ignored.trim().split(/\r?\n/), outputs)
})

test('ignored reformat commits are recorded as full hashes', () => {
    // git 只接受完整的 40 位提交号，缩写或带说明的行会让 git blame 直接报错。
    const recorded = readFileSync(resolve(repositoryRoot, '.git-blame-ignore-revs'), 'utf8')
        .split('\n')
        .filter((line) => line.trim() && !line.startsWith('#'))
    assert.ok(recorded.length > 0)
    assert.deepEqual(
        recorded.filter((hash) => !/^[0-9a-f]{40}$/.test(hash)),
        [],
    )
})

test('logic tests run without a browser and stay registered with their modules', () => {
    const specs = readdirSync(resolve(repositoryRoot, '.dev/tests')).filter((file) => file.endsWith('.spec.ts'))
    const tagged = specs
        .filter((file) => /'@logic'/.test(readFileSync(resolve(repositoryRoot, '.dev/tests', file), 'utf8')))
        .map((file) => file.replace(/\.spec\.ts$/, ''))
    assert.deepEqual(tagged, logicSpecs, '含 @logic 用例的文件应登记在 logicSpecs')
    for (const file of logicSpecs) assert.ok(specs.includes(file + '.spec.ts'), file)
    const owners = new Set(
        moduleCatalog.filter((module) => module.checks.includes('logic:' + module.id)).map((module) => module.id),
    )
    for (const module of moduleCatalog) {
        for (const check of module.checks.filter((name) => name.startsWith('logic:'))) {
            assert.ok(module.id === check.slice(6) && owners.has(module.id), module.id + ' 的 ' + check)
        }
    }
    const catalog = browserCatalog('1')
    const workbenchLogic = new RegExp(logicGrep(['bookmarks.sync']))
    const workbenchBrowser = new RegExp(browserGrep(['bookmarks.sync'], ['bookmarks.sync']))
    for (const tags of ['@logic @bookmarks.sync', '@bookmarks.sync @logic']) {
        const title = 'home-sync.spec.ts disposal ' + tags
        assert.match(title, workbenchLogic)
        assert.doesNotMatch(title, workbenchBrowser)
    }
    assert.match('home-sync.spec.ts resume @bookmarks.sync', workbenchBrowser)
    assert.doesNotMatch('home-sync.spec.ts resume @bookmarks.sync', workbenchLogic)
    const rows = catalog.filter((row) => new RegExp(logicGrep(['fantasy.goals'])).test(row.title))
    for (const web of ['full', ['fantasy.goals', 'calendar.dates']]) {
        const selected = new RegExp(browserGrep(web))
        const remaining = new RegExp(browserGrep(web, ['fantasy.goals']))
        for (const row of catalog)
            assert.equal(remaining.test(row.title), selected.test(row.title) && !rows.includes(row), row.title)
        assert.ok(remaining.test('other.spec.ts unregistered @logic @fantasy.goals'))
    }
    assert.equal(rows.length, 4)
    assert.ok(rows.every((row) => row.file === 'goals.spec.ts' && row.tags.includes('logic')))
    assert.equal(catalog.filter((row) => new RegExp(logicGrep(['calendar.dates'])).test(row.title)).length, 9)
    assert.equal(
        catalog.some(
            (row) => row.file === 'agent.spec.ts' && new RegExp(logicGrep(['agent.composer'])).test(row.title),
        ),
        false,
    )
    for (const [path, logic] of [
        ['app/src/features/fantasy-assistant/goals/progress.ts', ['fantasy.economy', 'fantasy.goals']],
        ['app/src/features/fantasy-assistant/recognition/match.ts', ['fantasy.recognition']],
        ['app/src/features/fantasy-assistant/earnings/earnings-ledger.ts', ['fantasy.earnings']],
        ['app/src/contracts/project-todos.ts', ['todos']],
        ['.dev/tests/task-dates.spec.ts', ['calendar.dates']],
        ['.dev/tests/goals.spec.ts', ['fantasy.goals']],
        ['app/src/features/notes/notes-data.ts', ['notes.tree']],
    ])
        assert.deepEqual(selectChecks([path]).logic, logic, path)
    assert.deepEqual(selectChecks(['app/src/features/agent/chat.ts']).logic, [])
    assert.equal(
        selectChecks(['app/src/features/fantasy-assistant/goals/progress.ts']).web.includes('fantasy.goals'),
        true,
        '浏览器用例保留',
    )
    assert.equal(
        jobOutputs({ web: [], source: false, package: false, server: false, windows: false, logic: ['fantasy.goals'] })
            .frontend,
        true,
    )
})

test('workspace write baselines run in both storage and feature checks without repeating in the browser', () => {
    const file = 'workspace-writes.spec.ts'
    const rows = browserCatalog('1').filter((row) => row.file === file)
    assert.equal(rows.length, 2)
    assert.deepEqual(selectChecks(['.dev/tests/' + file]).logic, ['core.storage'])
    for (const [id, path] of [
        ['todos.sync', 'app/src/features/project-todos/desktop-board.ts'],
        ['notes.sync', 'app/src/features/notes/notes-storage.ts'],
    ]) {
        const row = rows.find((test) => test.tags.includes(id))
        assert.ok(row, id)
        assert.match(row.title, new RegExp(logicGrep(['core.storage'])))
        const { logic, web } = selectChecks([path])
        assert.match(row.title, new RegExp(logicGrep(logic)))
        assert.doesNotMatch(row.title, new RegExp(browserGrep(web, logic)))
    }
})

test('a failed quick check reports timing and propagates a nonzero exit code', () => {
    assert.throws(
        () =>
            execFileSync(process.execPath, ['.dev/scripts/test.mjs', 'module', 'no-such-module'], {
                cwd: repositoryRoot,
                encoding: 'utf8',
                stdio: 'pipe',
            }),
        (error) => {
            assert.equal(error.status, 1)
            assert.match(error.stdout, /\[开始\].*验证总计/)
            assert.match(error.stdout, /\[结束\].*退出码 1 · \d+\.\d+ 秒/)
            return true
        },
    )
})

test('Git lookup failure preserves full CI outputs even with explicit UI choices', () => {
    const temp = mkdtempSync(resolve(tmpdir(), 'aye-scope-'))
    try {
        const file = resolve(temp, 'github-output')
        const output = execFileSync(
            process.execPath,
            [
                '.dev/scripts/test.mjs',
                'verify',
                '--dry-run',
                '--github-output',
                '--task',
                'UI',
                '--task',
                'fix',
                '--module',
                'agent.composer,home.composer',
                '--base',
                'invalid..revision',
            ],
            {
                cwd: repositoryRoot,
                encoding: 'utf8',
                stdio: 'pipe',
                env: { ...process.env, GITHUB_OUTPUT: file },
            },
        )
        assert.match(output, /L5/)
        assert.match(output, /未登记路径/)
        assert.match(output, /未加载 Playwright/)
        assert.match(output, /--module home\.composer/)
        assert.match(output, /--module agent\.composer/)
        assert.equal(readFileSync(file, 'utf8'), 'frontend=true\nbrowser=true\nserver=true\nwindows=true\n')
    } finally {
        rmSync(temp, { recursive: true, force: true })
    }
})
