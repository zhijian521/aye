import { getModule, logicSpecs, moduleById, moduleCatalog, moduleTests, selectors } from './module-catalog.mjs'

export { moduleById, moduleCatalog, moduleTests }

const fullChecks = ['web:full', 'server', 'windows']
const reminderChecks = getModule('reminders').checks
const rules = [
    [
        /^app\/src\/shared\/calendar-date\.ts$/,
        [
            ...new Set([...getModule('calendar.dates').checks, ...reminderChecks]),
            'logic:habits.sync',
            'logic:todos',
            'web:agent.assistant',
            'server',
            'windows',
        ],
    ],
    [
        /^app\/src\/features\/workbench\/workbench-sync\.ts$/,
        [
            ...getModule('home.shortcuts.sync').checks,
            ...getModule('bookmarks.sync').checks,
            'web:home.composer',
            'web:agent.assistant',
        ],
    ],
    [
        /^app\/src\/features\/reminders\/reminder-tools\.ts$/,
        ['web:reminders', 'web:calendar', 'web:todos', 'web:agent.assistant', 'web:agent.permission', 'windows'],
    ],
    [
        /^app\/src\/features\/workbench\/bookmark-tools\.ts$/,
        ['web:bookmarks', 'web:agent.assistant', 'web:agent.permission', 'windows'],
    ],
    [/^app\/src\/features\/reminders\/Reminder(?:Card|Symbol)\.vue$/, ['web:reminders.card']],
    [
        /^app\/src\/(?:features\/reminders\/(?:schedule|reminders)\.ts|app\/reminder-(?:notices|sources)\.ts|desktop\/reminders\.ts)$|^app\/src-tauri\/src\/notification\.rs$/,
        [...reminderChecks, 'windows'],
    ],
    [/^app\/src\/(?:features\/reminders\/|shared\/(?:reminders\.ts|Reminder(?:Field|Time)\.vue))/, reminderChecks],
    [/^app\/src\/localization\/messages\/reminders\//, ['web:reminders', 'web:localization']],
    [
        /^app\/src\/contracts\/reminders\.ts$|^server\/src\/modules\/reminders\//,
        ['server', 'windows', 'web:reminders', 'web:account.sync'],
    ],
    [
        /^(?:\.dev\/tests\/reminder-schedule\.spec\.ts|\.dev\/playwright\/playwright\.reminders\.config\.ts)$/,
        ['web:reminders', 'logic:reminders'],
    ],
    [/^\.dev\/tests\/reminders\.spec\.ts$/, ['web:reminders']],
    [/^app\/src\/shared\/PinField\.vue$/, ['web:notes.editor', 'web:agent.provider']],
    [
        /^app\/src\/shared\/read-attachment\.ts$/,
        ['web:settings.pet', 'web:agent.composer', 'web:agent.chat', 'windows'],
    ],
    [
        /^(?:app\/pet\.html$|app\/src\/app\/pet(?:\/|-links\.ts$)|app\/src\/(?:desktop|contracts)\/pet\.ts$|app\/src-tauri\/(?:src\/pet\.rs|src\/pet\/.+\.rs|capabilities\/pet-window\.json)$)/,
        getModule('settings.pet').checks,
    ],
    [/^app\/src\/app\/brand\.svg$/, ['web:full', 'windows']],
    [/^app\/src\/desktop\/window-zoom\.ts$/, getModule('settings.zoom').checks],
    [
        /^app\/src\/features\/notes\/(?:NotesLibrary|NotesOutline)\.vue$/,
        ['web:notes.tree', 'web:notes.editor', 'web:home-notes'],
    ],
    [
        /^app\/src\/features\/workbench\/QuickComposer\.vue$/,
        ['web:home.composer', 'web:agent.assistant', 'web:settings.pet'],
    ],
    [/^app\/src\/features\/workbench\/useQuickComposer\.ts$/, ['web:home.composer', 'web:agent.assistant']],
    [/^app\/src\/features\/notes\/NotesPage\.vue$/, ['web:notes', 'web:settings.pet']],
    [/^app\/src\/shared\/chat\/ChatComposer\.vue$/, ['web:shared.chat', 'web:settings.pet']],
    [/^app\/src\/features\/workbench\/QuickInputDialog\.vue$/, ['web:home.composer', 'web:shell']],
    [
        /^app\/src\/features\/workbench\/(?:HomeTileList|SortableHomeTile|BookmarkCard)\.vue$/,
        ['web:home.shortcuts', 'web:bookmarks'],
    ],
    [/^app\/src\/features\/project-todos\/habits\/HabitPlanner\.vue$/, ['web:habits', 'web:home.shortcuts']],
    [
        /^app\/src\/features\/fantasy-assistant\/tools\/ToolDirectory\.vue$/,
        [...getModule('fantasy.navigation').checks, 'web:home.shortcuts'],
    ],
    [
        /^app\/src\/shared\/sortable-grid\.ts$/,
        ['web:home.shortcuts', 'web:bookmarks', 'web:fantasy.characters', 'web:fantasy.economy'],
    ],
    [/^(?:docs\/|(?:AGENTS|README)\.md$|server\/README\.md$)/, []],
    [/^(?:package(?:-lock)?\.json|app\/src\/(?:main|lib)\.ts)$/, fullChecks],
    [
        /^app\/src\/features\/project-todos\/todo-queries\.ts$/,
        ['logic:todos', 'web:agent.assistant', 'web:home-tasks', 'web:todos', 'logic:calendar.dates'],
    ],
    [
        /^app\/src\/features\/project-todos\/todo-actions\.ts$/,
        ['web:agent.assistant', 'web:todos', 'web:calendar', 'web:home-tasks', 'logic:todos', 'windows'],
    ],
    [
        /^app\/src\/(?:contracts\/workbench-tools|shared\/workbench-page|app\/workbench-tools|features\/agent\/workbench)\.ts$|^app\/src\/features\/agent\/WorkbenchReview\.vue$/,
        [
            'web:agent.assistant',
            'web:agent.project',
            'web:agent.permission',
            'web:todos',
            'web:notes.editor',
            'web:calendar',
            'web:reminders',
            'web:bookmarks',
            'logic:todos',
        ],
    ],
    [
        /^app\/src\/features\/notes\/note-tools\.ts$/,
        [
            'web:agent.assistant',
            'web:agent.permission',
            'web:notes.editor',
            'web:notes.sync',
            'web:home-notes',
            'windows',
        ],
    ],
    [
        /^app\/src\/features\/project-todos\/habits\/habit-plan\.ts$/,
        ['web:habits', 'web:calendar', 'web:reminders', 'server', 'windows'],
    ],
    [
        /^app\/src\/features\/project-todos\/habits\/(?:plan-note\.ts|PlanReading\.vue|PlanEditor\.vue)$/,
        ['web:habits', 'web:notes'],
    ],
    [
        /^app\/src\/features\/project-todos\/habits\/(?:habit-tools|plan-template)\.ts$/,
        ['web:agent.assistant', 'web:habits', 'web:notes', 'web:reminders', 'windows'],
    ],
    [
        /^app\/src\/features\/project-todos\/habits\/habit-queries\.ts$/,
        ['web:agent.assistant', 'web:habits', 'windows'],
    ],
    [/^app\/src\/features\/project-todos\/(?:TodoCardGrid|AgendaSectionIcon)\.vue$/, ['web:todo-agenda']],
    [/^app\/src\/features\/project-todos\/TaskAgenda\.vue$/, ['web:todo-agenda', 'web:home-tasks']],
    [
        /^app\/src\/features\/project-todos\/(?:transfer|project-todos-sync)\.ts$/,
        [
            'logic:todos',
            'web:agent.assistant',
            'web:todos',
            'web:calendar',
            'web:home-tasks',
            'web:habits',
            'web:account',
            'server',
            'windows',
        ],
    ],
    [
        /^app\/src\/features\/project-todos\/(?:desktop-board|local-project-todos)\.ts$/,
        [
            'logic:todos',
            'web:agent.assistant',
            'web:account.sync',
            'web:reminders',
            'web:todos.archive',
            'web:todos',
            'web:calendar',
            'web:habits',
            'web:home-tasks',
            'windows',
        ],
    ],
    [
        /^app\/src\/features\/notes\/(?:note-title|note-encryption|note-protection|notes-data)\.ts$/,
        ['web:notes', 'web:home-notes', 'logic:notes.tree'],
    ],
    [/^app\/src\/features\/account\/service-errors\.ts$/, ['web:full']],
    [/^app\/src\/features\/account\/AccountDialogs\.vue$/, ['web:account']],
    [/^app\/src\/features\/account\/AdminPanel\.vue$/, ['web:admin']],
    [
        /^app\/src\/features\/agent\/(?:MemoryDialog\.vue|memory\.ts)$/,
        ['web:agent.memory', 'web:agent.chat', 'web:agent.assistant', 'web:agent.project'],
    ],
    [
        /^app\/src\/features\/agent\/(?:ExtensionDialog|ClientAccess)\.vue$/,
        ['web:agent.extensions', 'web:agent.chat', 'web:agent.assistant', 'web:agent.project'],
    ],
    [/^app\/src\/features\/agent\/ComposerChoices\.vue$/, ['web:agent.composer']],
    [
        /^app\/src\/features\/agent\/(?:ProjectTeam(?:Check|Choice|Progress)\.vue|TeamActivity\.vue|team-activity\.ts)$/,
        ['web:agent.teams', 'web:agent.project', 'web:agent.composer'],
    ],
    [/^app\/src\/features\/agent\/project-work\.ts$/, ['web:agent.project', 'web:agent.sidebar', 'web:shell']],
    [/^app\/src\/features\/agent\/project-directory\.ts$/, ['web:agent', 'windows']],
    [
        /^app\/src\/features\/agent\/project-engines\.ts$/,
        ['web:agent.engine', 'web:agent.project', 'web:agent.chat', 'web:agent.assistant'],
    ],
    [
        /^app\/src\/features\/agent\/provider-settings\.ts$/,
        ['web:agent.provider', 'web:agent.composer', 'web:agent.chat', 'web:agent.project'],
    ],
    [/^app\/src\/features\/agent\/chat\.ts$/, ['web:agent']],
    [
        /^app\/src\/features\/fantasy-assistant\/recognition\/ScreenshotOcr\.vue$/,
        ['web:fantasy.ocr', 'web:fantasy.recognition'],
    ],
    [
        /^(?:app\/src-tauri\/src\/assistant_backup\/local\.rs|app\/src\/desktop\/fantasy-space\.ts|app\/src\/features\/fantasy-assistant\/tools\/FantasyLocalCopy\.vue)$/,
        ['web:fantasy.sync', 'web:account.sync', 'web:fantasy.backup', 'windows'],
    ],
    [
        /^(?:app\/src-tauri\/src\/(?:assistant_backup\/sync(?:\.rs|\/.*)|earnings\/sync\.rs)|app\/src\/features\/fantasy-assistant\/sync\.ts|server\/(?:src\/modules\/fantasy\/.*|tests\/(?:fantasy\.test\.mjs|fixtures\/fantasy-delta\.json)|migrations\/\d+_fantasy_.*))$/,
        ['web:fantasy.sync', 'web:account.sync', 'web:fantasy', 'windows', 'server'],
    ],
    [/^app\/src-tauri\/src\/fantasy_store\.rs$/, ['web:fantasy', 'windows']],
    [
        /^app\/src\/features\/fantasy-assistant\/FantasyFilters\.vue$/,
        ['web:fantasy.economy', 'web:fantasy.goals', 'web:fantasy.resources'],
    ],
    [/^app\/src\/features\/fantasy-assistant\/recognition\/fengyao-maps\.json$/, ['web:fantasy', 'windows']],
    [
        /^app\/src\/features\/fantasy-assistant\/(?:characters\/(?:metrics|roster|schools)\.ts|characters\/icon-catalog\/.+|earnings\/earnings-ledger\.ts|tools\/(?:level-costs\.json|device-preferences\.ts))$/,
        ['web:fantasy', 'logic:fantasy.earnings'],
    ],
    [
        /^app\/src\/features\/fantasy-assistant\/characters\/(?:Character(?:History|HistoryAsset|GearDetails)\.vue|(?:growth-history|gear-properties|asset-readouts|game-icons)\.ts)$/,
        ['web:fantasy.characters', 'web:fantasy.economy', 'web:fantasy.goals', 'web:fantasy.overview'],
    ],
    [
        /^app\/src\/features\/fantasy-assistant\/(?:economy\/Warehouse(?:Editor|Page)\.vue|characters\/(?:Character(?:AssetEditor|AssetStats|Import|StockPicker)\.vue|asset-editor\.css|(?:assets|character-form)\.ts))$/,
        ['web:fantasy.characters', 'web:fantasy.economy', 'web:fantasy.ocr'],
    ],
    [
        /^app\/src-tauri\/src\/characters\/warehouse\.rs$/,
        ['web:fantasy.characters', 'web:fantasy.economy', 'web:fantasy.backup', 'web:fantasy.overview', 'windows'],
    ],
    [
        /^app\/src\/features\/fantasy-assistant\/(?:economy\/money|goals\/progress)\.ts$/,
        [
            'web:fantasy.overview',
            'web:fantasy.goals',
            'web:fantasy.economy',
            'logic:fantasy.goals',
            'logic:fantasy.economy',
        ],
    ],
    [
        /^app\/src\/features\/fantasy-assistant\/recognition\/(?:reminder-preferences|ghost-test-mode)\.ts$/,
        ['web:fantasy.recognition', 'web:fantasy.backup'],
    ],
    [/^app\/src\/features\/fantasy-assistant\/tools\/(?:growth|growth-plan)\.ts$/, ['web:fantasy.goals']],
    [/^app\/src\/features\/fantasy-assistant\/tools\/calendar\.ts$/, ['web:fantasy.calendar', 'web:fantasy.alarm']],
    [
        /^app\/src\/features\/fantasy-assistant\/tools\/alarms\.ts$/,
        ['web:fantasy.alarm', 'web:fantasy.calendar', 'web:fantasy.backup', 'web:fantasy.recognition'],
    ],
    [
        /^app\/src\/features\/fantasy-assistant\/preferences\.ts$/,
        ['web:fantasy.navigation', 'web:fantasy.overview', 'web:fantasy.economy', 'web:fantasy.backup'],
    ],
    [
        /^app\/src\/features\/fantasy-assistant\/(?:economy\/automatic|earnings\/ledger-report)\.ts$/,
        ['web:fantasy.earnings', 'web:fantasy.overview', 'web:fantasy.economy', 'logic:fantasy.earnings'],
    ],
    [
        /^app\/src\/features\/fantasy-assistant\/tools\/(?:BusinessSettings\.vue|snapshots\.ts)$/,
        ['web:fantasy.backup', 'web:fantasy.earnings', 'web:fantasy.economy', 'windows'],
    ],
    [
        /^app\/src\/features\/fantasy-assistant\/tools\/AssistantBackup\.vue$/,
        ['web:fantasy.backup', 'web:fantasy.earnings', 'web:fantasy.economy', 'web:fantasy.alarm', 'windows'],
    ],
    [
        /^app\/src\/features\/fantasy-assistant\/earnings\/ledger-writes\.ts$/,
        ['web:fantasy.backup', 'web:fantasy.earnings', 'web:fantasy.economy', 'logic:fantasy.earnings'],
    ],
    [
        /^app\/src\/features\/fantasy-assistant\/tools\/assistant-backup\.ts$/,
        ['web:fantasy.backup', 'web:fantasy.alarm', 'web:fantasy.recognition', 'web:fantasy.earnings', 'windows'],
    ],
    [
        /^app\/src\/features\/fantasy-assistant\/goals\/icons\/(?:armor|companion|crystal|tome)\.svg$/,
        ['web:fantasy.goals', 'web:fantasy.economy', 'web:fantasy.overview'],
    ],
    [
        /^app\/src\/features\/fantasy-assistant\/economy\/(?:icons\/(?:daily|goods)\.svg|market-icons\.ts)$/,
        ['web:fantasy.earnings', 'web:fantasy.economy', 'web:fantasy.overview'],
    ],
    [
        /^app\/src\/features\/fantasy-assistant\/economy\/(?:icons\/yuan\.svg|account-categories\.ts)$/,
        ['web:fantasy.economy', 'web:fantasy.overview'],
    ],
    [
        /^app\/src\/features\/fantasy-assistant\/goals\/icons\/money\.svg$/,
        ['web:fantasy.goals', 'web:fantasy.earnings', 'web:fantasy.economy', 'web:fantasy.overview'],
    ],
    [
        /^app\/src\/features\/fantasy-assistant\/goals\/icons\/experience\.svg$/,
        ['web:fantasy.goals', 'web:fantasy.earnings', 'web:fantasy.economy', 'web:fantasy.overview'],
    ],
    [
        /^app\/src\/features\/fantasy-assistant\/economy\/(?:EconomyPage|AccountBook)\.vue$/,
        ['web:fantasy.characters', 'web:fantasy.economy'],
    ],
    [/^app\/public\/game\//, ['web:fantasy']],
    [/^app\/src\/localization\/messages\/todos\//, ['web:todos', 'web:calendar', 'web:home-tasks']],
    [/^app\/src\/localization\/messages\/settings\//, ['web:settings', 'web:settings.pet']],
    [/^app\/src\/localization\/messages\/(calendar|habits|notes)\//, (match) => [`web:${match[1]}`]],
    [/^app\/src\/localization\/messages\/workbench\//, ['web:home', 'web:bookmarks']],
    [/^app\/src\/localization\/messages\/account\//, ['web:account', 'web:settings']],
    [/^app\/src\/localization\/messages\/admin\//, ['web:admin']],
    [/^app\/src\/localization\/messages\/agent\//, ['web:agent']],
    [/^app\/src\/localization\/messages\/component-(?:catalog|patterns|previews)\//, ['web:components']],
    [/^app\/src\/localization\/messages\/fantasy-assistant\//, ['web:fantasy', 'web:localization']],
    [
        /^app\/src\/localization\/pagination\.ts$/,
        [
            'web:admin',
            'web:components',
            'web:todos.archive',
            'web:fantasy.resources',
            'web:fantasy.goals',
            'web:fantasy.economy',
            'web:fantasy.earnings',
        ],
    ],
    [
        /^app\/src\/features\/fantasy-assistant\/(?:economy\/(?:Market(?:Quick|Editor|Icon)\.vue|market\.ts)|earnings\/role-links\.ts|quick-catalog\.ts)$/,
        ['web:fantasy.economy', 'web:fantasy.earnings'],
    ],
    [/^app\/src\/localization\//, ['web:full']],
    [
        /^app\/src\/contracts\/(?:project-todos|todo-exchange)\.ts$|^server\/tests\/fixtures\/project-todo-commands\.json$/,
        ['web:todos', 'web:calendar', 'web:home-tasks', 'server', 'logic:todos'],
    ],
    [
        /^app\/src\/contracts\/habits\.ts$|^server\/tests\/(?:fixtures\/habit-delta\.json|habit-contract\.test\.mjs)$/,
        ['web:habits', 'logic:habits.sync', 'server'],
    ],
    [/^app\/src\/contracts\/notes\.ts$/, ['web:notes', 'web:home-notes', 'server', 'logic:notes.tree']],
    [/^app\/src\/contracts\/bookmarks\.ts$/, ['web:bookmarks', 'server']],
    [
        /^app\/src\/contracts\/home-shortcuts\.ts$|^server\/src\/modules\/home-shortcuts\/|^server\/migrations\/021_workbench_preferences\.sql$/,
        ['web:home.shortcuts.sync', 'web:account.sync', 'server', 'windows'],
    ],
    [
        /^app\/src\/contracts\/agent-teams\.ts$|^app\/src-tauri\/src\/workspace\/objects\/agent_teams\.rs$/,
        ['web:agent.teams', 'web:agent.project', 'web:agent.provider', 'windows'],
    ],
    [
        /^app\/src-tauri\/src\/agent\/projects\/work\/(?:background|handoff(?:\/(?:member|report))?|execution|team|worktrees(?:\/cleanup)?|tests\/teams(?:\/(?:execution|worktrees))?)\.rs$/,
        [
            'web:agent.teams',
            'web:agent.project',
            'web:agent.permission',
            'web:agent.provider',
            'web:agent.sidebar',
            'windows',
        ],
    ],
    [
        /^app\/src\/(?:contracts|desktop)\/agent-(?:chat|engine|projects|provider|memory|extensions)\.ts$/,
        ['web:agent', 'windows'],
    ],
    [
        /^app\/src-tauri\/src\/agent\/chat\/(?:workbench\.rs|tests\/candidate\.rs)$/,
        ['web:agent.assistant', 'web:agent.chat', 'web:agent.project', 'web:agent.permission', 'windows'],
    ],
    [
        /^app\/src-tauri\/src\/agent\/chat\/(?:shared\.rs|tests\/plain\.rs)$/,
        ['web:agent.chat', 'web:agent.assistant', 'windows'],
    ],
    [/^app\/src-tauri\/src\/agent\/provider\/cloud\.rs$/, ['web:agent', 'windows', 'server']],
    [/^app\/src-tauri\/src\/agent(?:\.rs$|\/)/, ['web:agent', 'windows']],
    [/^app\/src\/contracts\//, fullChecks],
    [/^(?:app\/src\/desktop\/|app\/src-tauri\/)/, ['web:full', 'windows']],
    [/^app\/src\/shared\/workspace\.ts$/, ['web:full', 'windows']],
    [/^app\/src\/(?:app|ui)\//, ['web:full']],
    [/^server\/src\/modules\/project-todos\//, ['server', 'web:todos', 'web:calendar', 'web:home-tasks']],
    [/^server\/src\/modules\/notes\//, ['server', 'web:notes', 'web:home-notes']],
    [/^server\/src\/modules\/habits\//, ['server', 'web:habits']],
    [/^server\/src\/modules\/agent-providers\//, ['server', 'web:agent']],
    [/^server\/src\/modules\/bookmarks\//, ['server', 'web:bookmarks']],
    [/^server\/src\/(?:modules\/admin\/overview|platform\/activity)\.ts$/, ['server', 'web:admin', 'web:account']],
    [/^server\/src\/modules\/admin\/routes\.ts$/, ['server', 'web:admin', 'web:account']],
    [/^server\/src\/modules\/(?:account|admin)\//, ['server', 'web:full']],
    [
        /^server\/src\/(?:app|db|main|security|platform\/(?:config|migrations))\.ts$|^server\/migrations\//,
        ['server', 'web:full'],
    ],
    [/^server\//, ['server']],
    [
        /^(?:\.dev\/tests\/task-dates\.spec\.ts|\.dev\/playwright\/playwright\.dates\.config\.ts)$/,
        [
            'web:calendar',
            'web:todos',
            'web:home-tasks',
            'web:todo-agenda',
            'web:habits',
            'web:reminders',
            'logic:calendar.dates',
        ],
    ],
    [
        /^(?:\.dev\/playwright\/playwright\.notes\.config\.ts|\.dev\/tests\/note-catalog\.spec\.ts)$/,
        ['web:notes', 'logic:notes.tree'],
    ],
    [/^\.dev\/tests\/habit-contract\.spec\.ts$/, ['web:habits', 'logic:habits.sync']],
    [/^\.dev\/tests\/account\.spec\.ts$/, ['web:account', 'web:admin', 'web:settings']],
    [/^\.dev\/tests\/localization\.spec\.ts$/, ['web:full']],
    [/^\.dev\/tests\/fixtures\/home\.ts$/, ['web:home', 'web:account.service', 'web:home-notes', 'web:bookmarks']],
    [/^\.dev\/tests\/theme\.spec\.ts$/, ['web:settings', 'web:agent', 'web:components', 'web:home', 'web:notes']],
    [
        /^\.github\/workflows\/|^\.dev\/hooks\/|^\.editorconfig$|^\.prettierrc\.json$|^\.prettierignore$|^\.dev\/playwright\/playwright\.logic\.config\.ts$|^\.dev\/scripts\/(?:typecheck|frontend-build|style-check|format|install-hooks|test(?:-scopes)?|module-(?:catalog|info))\.mjs$|^\.dev\/tests\/(?:test-scopes|verify)\.test\.mjs$/,
        fullChecks,
    ],
    [/^\.dev\/tests\/(architecture\.test\.mjs|localization\.test\.mjs|tsconfig\.workbench\.json)$/, ['source']],
    [
        /^\.dev\/tests\/package(?:-consumer\.ts|\.test\.mjs)$|^\.dev\/tests\/tsconfig\.json$|^app\/vite\.lib\.config\.ts$|^app\/style\.css\.d\.ts$/,
        ['package'],
    ],
    [/^\.dev\/tests\/workbench\.spec\.ts$/, ['web:shell']],
    [/^\.dev\/scripts\/opencode-manifest\.mjs$/, ['windows']],
    [/^\.dev\/tests\/agent-opencode-p0\//, ['windows']],
    [/^\.dev\/tests\/agent-desktop\//, ['web:agent', 'web:agent.teams', 'windows']],
    [
        /^\.dev\/tests\/fixtures\/(?:component-gallery|workbench)\.ts$/,
        ['web:components', 'web:shell', 'web:localization', 'web:settings'],
    ],
    [/^\.dev\/tests\/fixtures\/project-board\.ts$/, ['web:todos']],
    [
        /^\.dev\/tests\/fixtures\/desktop-habits\.ts$/,
        ['logic:habits.sync', 'web:habits', 'web:agent.assistant', 'web:account.sync'],
    ],
    [
        /^\.dev\/tests\/fixtures\/desktop-notes\.ts$/,
        ['logic:notes.sync', 'web:notes.sync', 'web:agent.assistant', 'web:account.sync'],
    ],
    [
        /^\.dev\/tests\/([^/]+)\.spec\.ts$/,
        (match) => {
            const owners = moduleCatalog.filter((entry) => entry.testFiles.includes(match[1]))
            // 每份用例文件只由一个模块整份选中，其余模块按标签选择。含逻辑用例的文件同时运行逻辑入口。
            const checks = owners.length ? owners.map((entry) => 'web:' + entry.id) : ['web:full']
            return logicSpecs.includes(match[1]) ? [...checks, ...owners.map((entry) => 'logic:' + entry.id)] : checks
        },
    ],
    [
        /^\.dev\/tests\/fixtures\/|^(?:\.dev\/playwright\/playwright\.config\.ts|app\/vite\.config\.ts|app\/index\.html)$/,
        ['web:full'],
    ],
]

const escape = (value) => value.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&')

export function playwrightGrep(modules) {
    const terms = new Set(['test-environment\\.spec\\.ts'])
    for (const id of modules) {
        const { files, tags } = selectors(id)
        for (const file of files) terms.add(escape(file + '.spec.ts'))
        for (const tag of tags) terms.add('@' + escape(tag))
    }
    return '(?:^|\\s)(?:' + [...terms].join('|') + ')(?=\\s|$)'
}

// 文件名和模块标签都可命中，@logic 与模块标签的先后顺序不影响选测。
export function logicGrep(modules) {
    return '^(?=.*\\s@logic(?=\\s|$)).*' + playwrightGrep(modules)
}

// 只排除同时满足逻辑阶段 testMatch 和 grep 的用例，开发模式仍沿用配置里的 grepInvert。
export function browserGrep(web, logic = []) {
    const include = web === 'full' ? '' : playwrightGrep(web)
    if (!logic.length) return include
    const files = logicSpecs.map((file) => escape(file + '.spec.ts')).join('|')
    const registered = '(?=.*(?:^|\\s)(?:' + files + ')(?=\\s|$))'
    return '^(?!' + registered + logicGrep(logic) + ').*' + include
}

// Shared entries such as ChatAttachments belong to both the chat and composer.
const ownership = moduleCatalog
    .flatMap((entry) => entry.paths.map((path) => ({ path, entry })))
    .sort((a, b) => b.path.length - a.path.length)

function pathChecks(path) {
    const owner = ownership.find((item) => (item.path.endsWith('/') ? path.startsWith(item.path) : item.path === path))
    const entries = owner ? ownership.filter((item) => item.path === owner.path).map((item) => item.entry) : []
    const spec = /^\.dev\/tests\/([^/]+)\.spec\.ts$/.exec(path)
    const owners = spec ? moduleCatalog.filter((entry) => entry.testFiles.includes(spec[1])) : entries
    const modules = owners.map((entry) => entry.id)
    const level = Math.max(0, ...owners.map((entry) => entry.level))
    for (const [pattern, checks] of rules) {
        const match = pattern.exec(path)
        if (match)
            return {
                path,
                modules,
                level,
                rule: pattern.source,
                checks: typeof checks === 'function' ? checks(match) : checks,
            }
    }
    if (entries.length)
        return {
            path,
            modules,
            level,
            rule: '模块路径 ' + owner.path,
            checks: [...new Set(entries.flatMap((entry) => entry.checks))],
        }
    return { path, modules, rule: '未登记路径', checks: fullChecks, unknown: true }
}

export const taskTypes = {
    doc: '文档',
    ui: '样式',
    ux: '交互',
    fix: '修复',
    feature: '功能',
    refactor: '重构',
    data: '数据',
    api: '接口',
    native: '原生',
    core: '核心架构',
    release: '发布',
}

const extraChecks = { data: ['source'], api: ['server'], native: ['windows'], core: fullChecks, release: fullChecks }

export function selectChecks(paths, modules = [], tasks = []) {
    const reasons = [...new Set(paths)].sort().map(pathChecks)
    for (const id of new Set(modules)) {
        const entry = getModule(id)
        reasons.push({
            path: '--module ' + id,
            modules: [id],
            rule: '指定模块',
            checks: entry.checks,
            level: entry.level,
        })
    }
    for (const task of new Set(tasks)) {
        if (!Object.hasOwn(taskTypes, task))
            throw new Error('未知任务类型 ' + task + '，可选 ' + Object.keys(taskTypes).join(', '))
        if (extraChecks[task]) reasons.push({ path: '--task ' + task, rule: '任务补充', checks: extraChecks[task] })
    }
    const selected = new Set(reasons.flatMap((reason) => reason.checks))
    const web = selected.has('web:full')
        ? 'full'
        : [...selected]
              .filter((name) => name.startsWith('web:'))
              .map((name) => name.slice(4))
              .sort()
    const plan = {
        reasons,
        web,
        tasks,
        logic: [...selected]
            .filter((name) => name.startsWith('logic:'))
            .map((name) => name.slice(6))
            .sort(),
        source: web !== 'full' && (selected.has('source') || web.length > 0),
        package: selected.has('package'),
        server: selected.has('server'),
        windows: selected.has('windows'),
    }
    return { ...plan, level: suggestedLevel(plan) }
}

// CI jobs read these four switches, so any browser, logic, source or package plan keeps the frontend job.
export function jobOutputs({ web, source, package: componentPackage, server, windows, logic = [] }) {
    const browser = web.length > 0
    return { frontend: browser || logic.length > 0 || source || componentPackage, browser, server, windows }
}

function suggestedLevel(plan) {
    const { web, reasons, tasks } = plan
    if (web === 'full') return 'L5'
    if (plan.windows || plan.server || plan.package || tasks.includes('data') || reasons.some((r) => r.level >= 4))
        return 'L4'
    if (web.length > 1 || reasons.some((r) => r.level >= 3)) return 'L3'
    if (!plan.source) return 'L0'
    const visual = tasks.some((t) => t === 'ui' || t === 'ux') && tasks.every((t) => ['ui', 'ux', 'doc'].includes(t))
    const local = reasons.every(
        (r) => !r.checks.length || r.path.startsWith('--module ') || /\.(vue|css|svg)$/.test(r.path),
    )
    return visual && local && web.length ? 'L1' : 'L2'
}
