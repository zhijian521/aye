import { getModule, logicSpecs, moduleById, moduleCatalog, moduleTests, selectors } from './module-catalog.mjs'

export { moduleById, moduleCatalog, moduleTests }

const fullChecks = ['web:full', 'server', 'windows']
const reminderChecks = getModule('reminders').checks
const rules = [
    [
        /^src\/features\/reminders\/reminder-tools\.ts$/,
        ['web:reminders', 'web:calendar', 'web:todos', 'web:agent.assistant', 'web:agent.permission', 'windows'],
    ],
    [
        /^src\/features\/workbench\/bookmark-tools\.ts$/,
        ['web:bookmarks', 'web:agent.assistant', 'web:agent.permission', 'windows'],
    ],
    [/^src\/features\/reminders\/Reminder(?:Card|Symbol)\.vue$/, ['web:reminders.card']],
    [
        /^src\/(?:features\/reminders\/(?:schedule|reminders)\.ts|app\/reminder-(?:notices|sources)\.ts|desktop\/reminders\.ts)$|^src-tauri\/src\/notification\.rs$/,
        [...reminderChecks, 'windows'],
    ],
    [/^src\/(?:features\/reminders\/|shared\/(?:reminders\.ts|Reminder(?:Field|Time)\.vue))/, reminderChecks],
    [/^src\/localization\/messages\/reminders\//, ['web:reminders', 'web:localization']],
    [
        /^src\/contracts\/reminders\.ts$|^server\/src\/modules\/reminders\//,
        ['server', 'windows', 'web:reminders', 'web:account.sync'],
    ],
    [
        /^(?:tests\/reminder-schedule\.spec\.ts|playwright\.reminders\.config\.ts)$/,
        ['web:reminders', 'logic:reminders'],
    ],
    [/^tests\/reminders\.spec\.ts$/, ['web:reminders']],
    [/^src\/shared\/PinField\.vue$/, ['web:notes.editor', 'web:agent.provider']],
    [/^src\/shared\/read-attachment\.ts$/, ['web:settings.pet', 'web:agent.composer', 'web:agent.chat', 'windows']],
    [
        /^(?:pet\.html$|src\/app\/pet\/|src\/(?:desktop|contracts)\/pet\.ts$|src-tauri\/(?:src\/pet\.rs|src\/pet\/.+\.rs|capabilities\/pet-window\.json)$)/,
        [
            'web:settings.pet',
            'web:shell',
            'web:home.composer',
            'web:home-tasks',
            'web:notes',
            'web:agent.composer',
            'web:fantasy.alarm',
            'web:reminders',
            'windows',
        ],
    ],
    [/^src\/app\/brand\.svg$/, ['web:full', 'windows']],
    [
        /^src\/features\/notes\/(?:NotesLibrary|NotesOutline)\.vue$/,
        ['web:notes.tree', 'web:notes.editor', 'web:home-notes'],
    ],
    [
        /^src\/features\/workbench\/(?:QuickComposer\.vue|useQuickComposer\.ts)$/,
        ['web:home.composer', 'web:agent.assistant'],
    ],
    [/^src\/features\/workbench\/QuickInputDialog\.vue$/, ['web:home.composer', 'web:shell']],
    [/^src\/features\/workbench\/(?:HomeTileList|SortableHomeTile)\.vue$/, ['web:home.shortcuts', 'web:bookmarks']],
    [
        /^src\/shared\/sortable-grid\.ts$/,
        ['web:home.shortcuts', 'web:bookmarks', 'web:fantasy.characters', 'web:fantasy.economy'],
    ],
    [/^(?:docs\/|(?:AGENTS|README)\.md$|server\/README\.md$)/, []],
    [/^(?:package(?:-lock)?\.json|src\/(?:main|lib)\.ts)$/, fullChecks],
    [
        /^src\/features\/project-todos\/todo-queries\.ts$/,
        ['logic:todos', 'web:agent.assistant', 'web:home-tasks', 'web:todos', 'logic:calendar.dates'],
    ],
    [
        /^src\/features\/project-todos\/todo-actions\.ts$/,
        ['web:agent.assistant', 'web:todos', 'web:calendar', 'web:home-tasks', 'logic:todos', 'windows'],
    ],
    [
        /^src\/(?:contracts\/workbench-tools|shared\/workbench-page|app\/workbench-tools|features\/agent\/workbench)\.ts$|^src\/features\/agent\/WorkbenchReview\.vue$/,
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
        /^src\/features\/notes\/note-tools\.ts$/,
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
        /^src\/features\/project-todos\/habits\/habit-plan\.ts$/,
        ['web:habits', 'web:calendar', 'web:reminders', 'server', 'windows'],
    ],
    [
        /^src\/features\/project-todos\/habits\/(?:plan-note\.ts|PlanReading\.vue|PlanEditor\.vue)$/,
        ['web:habits', 'web:notes'],
    ],
    [
        /^src\/features\/project-todos\/habits\/(?:habit-tools|plan-template)\.ts$/,
        ['web:agent.assistant', 'web:habits', 'web:notes', 'web:reminders', 'windows'],
    ],
    [/^src\/features\/project-todos\/habits\/habit-queries\.ts$/, ['web:agent.assistant', 'web:habits', 'windows']],
    [/^src\/features\/project-todos\/TodoCardGrid\.vue$/, ['web:todo-agenda']],
    [/^src\/features\/project-todos\/TaskAgenda\.vue$/, ['web:todo-agenda', 'web:home-tasks']],
    [
        /^src\/features\/project-todos\/transfer\.ts$/,
        [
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
        /^src\/features\/project-todos\/desktop-board\.ts$/,
        [
            'web:agent.assistant',
            'web:account.sync',
            'web:todos',
            'web:calendar',
            'web:habits',
            'web:home-tasks',
            'windows',
        ],
    ],
    [
        /^src\/features\/notes\/(?:note-title|note-encryption|note-protection|notes-data)\.ts$/,
        ['web:notes', 'web:home-notes', 'logic:notes.tree'],
    ],
    [/^src\/features\/account\/service-errors\.ts$/, ['web:full']],
    [/^src\/features\/account\/AccountDialogs\.vue$/, ['web:account']],
    [/^src\/features\/account\/AdminPanel\.vue$/, ['web:admin']],
    [
        /^src\/features\/agent\/(?:MemoryDialog\.vue|memory\.ts)$/,
        ['web:agent.memory', 'web:agent.chat', 'web:agent.assistant', 'web:agent.project'],
    ],
    [
        /^src\/features\/agent\/(?:ExtensionDialog|ClientAccess)\.vue$/,
        ['web:agent.extensions', 'web:agent.chat', 'web:agent.assistant', 'web:agent.project'],
    ],
    [/^src\/features\/agent\/ComposerChoices\.vue$/, ['web:agent.composer']],
    [/^src\/features\/agent\/project-work\.ts$/, ['web:agent.project', 'web:agent.sidebar', 'web:shell']],
    [/^src\/features\/agent\/project-directory\.ts$/, ['web:agent', 'windows']],
    [/^src\/features\/agent\/project-engines\.ts$/, ['web:agent.engine', 'web:agent.project', 'web:agent.chat']],
    [
        /^src\/features\/agent\/provider-settings\.ts$/,
        ['web:agent.provider', 'web:agent.composer', 'web:agent.chat', 'web:agent.project'],
    ],
    [/^src\/features\/agent\/chat\.ts$/, ['web:agent']],
    [
        /^src\/features\/fantasy-assistant\/recognition\/ScreenshotOcr\.vue$/,
        ['web:fantasy.ocr', 'web:fantasy.recognition'],
    ],
    [
        /^(?:src-tauri\/src\/assistant_backup\/local\.rs|src\/desktop\/fantasy-space\.ts|src\/features\/fantasy-assistant\/tools\/FantasyLocalCopy\.vue)$/,
        ['web:fantasy.sync', 'web:account.sync', 'web:fantasy.backup', 'windows'],
    ],
    [
        /^(?:src-tauri\/src\/(?:assistant_backup\/sync(?:\.rs|\/.*)|earnings\/sync\.rs)|src\/features\/fantasy-assistant\/sync\.ts|server\/(?:src\/modules\/fantasy\/.*|tests\/(?:fantasy\.test\.mjs|fixtures\/fantasy-delta\.json)|migrations\/\d+_fantasy_.*))$/,
        ['web:fantasy.sync', 'web:account.sync', 'web:fantasy', 'windows', 'server'],
    ],
    [/^src-tauri\/src\/fantasy_store\.rs$/, ['web:fantasy', 'windows']],
    [
        /^src\/features\/fantasy-assistant\/FantasyFilters\.vue$/,
        ['web:fantasy.economy', 'web:fantasy.goals', 'web:fantasy.resources'],
    ],
    [/^src\/features\/fantasy-assistant\/recognition\/fengyao-maps\.json$/, ['web:fantasy', 'windows']],
    [
        /^src\/features\/fantasy-assistant\/(?:characters\/(?:metrics|roster|schools)\.ts|characters\/icon-catalog\/.+|earnings\/earnings-ledger\.ts|tools\/(?:level-costs\.json|device-preferences\.ts))$/,
        ['web:fantasy', 'logic:fantasy.earnings'],
    ],
    [
        /^src\/features\/fantasy-assistant\/characters\/(?:Character(?:History|HistoryAsset|GearDetails)\.vue|(?:growth-history|gear-properties|asset-readouts|game-icons)\.ts)$/,
        ['web:fantasy.characters', 'web:fantasy.economy', 'web:fantasy.goals', 'web:fantasy.overview'],
    ],
    [
        /^src\/features\/fantasy-assistant\/(?:economy\/Warehouse(?:Editor|Page)\.vue|characters\/(?:Character(?:AssetEditor|AssetStats|Import|StockPicker)\.vue|asset-editor\.css|(?:assets|character-form)\.ts))$/,
        ['web:fantasy.characters', 'web:fantasy.economy', 'web:fantasy.ocr'],
    ],
    [
        /^src-tauri\/src\/characters\/warehouse\.rs$/,
        ['web:fantasy.characters', 'web:fantasy.economy', 'web:fantasy.backup', 'web:fantasy.overview', 'windows'],
    ],
    [
        /^src\/features\/fantasy-assistant\/(?:economy\/money|goals\/progress)\.ts$/,
        [
            'web:fantasy.overview',
            'web:fantasy.goals',
            'web:fantasy.economy',
            'logic:fantasy.goals',
            'logic:fantasy.economy',
        ],
    ],
    [
        /^src\/features\/fantasy-assistant\/recognition\/(?:reminder-preferences|ghost-test-mode)\.ts$/,
        ['web:fantasy.recognition', 'web:fantasy.backup'],
    ],
    [/^src\/features\/fantasy-assistant\/tools\/(?:growth|growth-plan)\.ts$/, ['web:fantasy.goals']],
    [/^src\/features\/fantasy-assistant\/tools\/calendar\.ts$/, ['web:fantasy.calendar', 'web:fantasy.alarm']],
    [
        /^src\/features\/fantasy-assistant\/tools\/alarms\.ts$/,
        ['web:fantasy.alarm', 'web:fantasy.calendar', 'web:fantasy.backup', 'web:fantasy.recognition'],
    ],
    [
        /^src\/features\/fantasy-assistant\/preferences\.ts$/,
        ['web:fantasy.navigation', 'web:fantasy.overview', 'web:fantasy.economy', 'web:fantasy.backup'],
    ],
    [
        /^src\/features\/fantasy-assistant\/(?:economy\/automatic|earnings\/ledger-report)\.ts$/,
        ['web:fantasy.earnings', 'web:fantasy.overview', 'web:fantasy.economy', 'logic:fantasy.earnings'],
    ],
    [
        /^src\/features\/fantasy-assistant\/tools\/(?:BusinessSettings\.vue|snapshots\.ts)$/,
        ['web:fantasy.backup', 'web:fantasy.earnings', 'web:fantasy.economy', 'windows'],
    ],
    [
        /^src\/features\/fantasy-assistant\/tools\/AssistantBackup\.vue$/,
        ['web:fantasy.backup', 'web:fantasy.earnings', 'web:fantasy.economy', 'web:fantasy.alarm', 'windows'],
    ],
    [
        /^src\/features\/fantasy-assistant\/earnings\/ledger-writes\.ts$/,
        ['web:fantasy.backup', 'web:fantasy.earnings', 'web:fantasy.economy', 'logic:fantasy.earnings'],
    ],
    [
        /^src\/features\/fantasy-assistant\/tools\/assistant-backup\.ts$/,
        ['web:fantasy.backup', 'web:fantasy.alarm', 'web:fantasy.recognition', 'web:fantasy.earnings', 'windows'],
    ],
    [
        /^src\/features\/fantasy-assistant\/goals\/icons\/(?:armor|companion|crystal|tome)\.svg$/,
        ['web:fantasy.goals', 'web:fantasy.economy', 'web:fantasy.overview'],
    ],
    [
        /^src\/features\/fantasy-assistant\/economy\/(?:icons\/(?:daily|goods)\.svg|market-icons\.ts)$/,
        ['web:fantasy.earnings', 'web:fantasy.economy', 'web:fantasy.overview'],
    ],
    [
        /^src\/features\/fantasy-assistant\/economy\/(?:icons\/yuan\.svg|account-categories\.ts)$/,
        ['web:fantasy.economy', 'web:fantasy.overview'],
    ],
    [
        /^src\/features\/fantasy-assistant\/goals\/icons\/money\.svg$/,
        ['web:fantasy.goals', 'web:fantasy.earnings', 'web:fantasy.economy', 'web:fantasy.overview'],
    ],
    [
        /^src\/features\/fantasy-assistant\/goals\/icons\/experience\.svg$/,
        ['web:fantasy.goals', 'web:fantasy.earnings', 'web:fantasy.economy', 'web:fantasy.overview'],
    ],
    [
        /^src\/features\/fantasy-assistant\/economy\/(?:EconomyPage|AccountBook)\.vue$/,
        ['web:fantasy.characters', 'web:fantasy.economy'],
    ],
    [/^public\/game\//, ['web:fantasy']],
    [/^src\/localization\/messages\/todos\//, ['web:todos', 'web:calendar', 'web:home-tasks']],
    [/^src\/localization\/messages\/settings\//, ['web:settings', 'web:settings.pet']],
    [/^src\/localization\/messages\/(calendar|habits|notes)\//, (match) => [`web:${match[1]}`]],
    [/^src\/localization\/messages\/workbench\//, ['web:home', 'web:bookmarks']],
    [/^src\/localization\/messages\/account\//, ['web:account', 'web:settings']],
    [/^src\/localization\/messages\/admin\//, ['web:admin']],
    [/^src\/localization\/messages\/agent\//, ['web:agent']],
    [/^src\/localization\/messages\/component-(?:catalog|patterns|previews)\//, ['web:components']],
    [/^src\/localization\/messages\/fantasy-assistant\//, ['web:fantasy', 'web:localization']],
    [
        /^src\/localization\/pagination\.ts$/,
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
        /^src\/features\/fantasy-assistant\/(?:economy\/(?:Market(?:Quick|Editor|Icon)\.vue|market\.ts)|earnings\/role-links\.ts|quick-catalog\.ts)$/,
        ['web:fantasy.economy', 'web:fantasy.earnings'],
    ],
    [/^src\/localization\//, ['web:full']],
    [
        /^src\/contracts\/(?:project-todos|todo-exchange)\.ts$|^server\/tests\/fixtures\/project-todo-commands\.json$/,
        ['web:todos', 'web:calendar', 'web:home-tasks', 'server', 'logic:todos'],
    ],
    [
        /^src\/contracts\/habits\.ts$|^server\/tests\/(?:fixtures\/habit-delta\.json|habit-contract\.test\.mjs)$/,
        ['web:habits', 'server'],
    ],
    [/^src\/contracts\/notes\.ts$/, ['web:notes', 'web:home-notes', 'server', 'logic:notes.tree']],
    [/^src\/contracts\/bookmarks\.ts$/, ['web:bookmarks', 'server']],
    [
        /^src\/(?:contracts|desktop)\/agent-(?:chat|engine|projects|provider|memory|extensions)\.ts$/,
        ['web:agent', 'windows'],
    ],
    [/^src-tauri\/src\/agent\/provider\/cloud\.rs$/, ['web:agent', 'windows', 'server']],
    [/^src-tauri\/src\/agent(?:\.rs$|\/)/, ['web:agent', 'windows']],
    [/^src\/contracts\//, fullChecks],
    [/^(?:src\/desktop\/|src-tauri\/)/, ['web:full', 'windows']],
    [/^src\/shared\/workspace\.ts$/, ['web:full', 'windows']],
    [/^src\/(?:app|ui)\//, ['web:full']],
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
        /^(?:tests\/task-dates\.spec\.ts|playwright\.dates\.config\.ts)$/,
        ['web:calendar', 'web:todos', 'web:home-tasks', 'web:todo-agenda', 'logic:calendar.dates'],
    ],
    [/^(?:playwright\.notes\.config\.ts|tests\/note-catalog\.spec\.ts)$/, ['web:notes', 'logic:notes.tree']],
    [/^tests\/habit-contract\.spec\.ts$/, ['web:habits']],
    [/^tests\/account\.spec\.ts$/, ['web:account', 'web:admin', 'web:settings']],
    [/^tests\/localization\.spec\.ts$/, ['web:full']],
    [/^tests\/fixtures\/home\.ts$/, ['web:home', 'web:account.service', 'web:home-notes', 'web:bookmarks']],
    [/^tests\/theme\.spec\.ts$/, ['web:settings', 'web:agent', 'web:components', 'web:home', 'web:notes']],
    [
        /^\.github\/workflows\/|^\.githooks\/|^\.editorconfig$|^\.prettierrc\.json$|^\.prettierignore$|^playwright\.logic\.config\.ts$|^scripts\/(?:typecheck|frontend-build|style-check|format|install-hooks|test(?:-scopes)?|module-(?:catalog|info))\.mjs$|^tests\/test-scopes\.test\.mjs$/,
        fullChecks,
    ],
    [/^tests\/(architecture\.test\.mjs|localization\.test\.mjs|tsconfig\.workbench\.json)$/, ['source']],
    [
        /^tests\/package(?:-consumer\.ts|\.test\.mjs)$|^tests\/tsconfig\.json$|^vite\.lib\.config\.ts$|^style\.css\.d\.ts$/,
        ['package'],
    ],
    [/^tests\/workbench\.spec\.ts$/, ['web:shell']],
    [
        /^tests\/fixtures\/(?:component-gallery|workbench)\.ts$/,
        ['web:components', 'web:shell', 'web:localization', 'web:settings'],
    ],
    [/^tests\/fixtures\/project-board\.ts$/, ['web:todos']],
    [
        /^tests\/([^/]+)\.spec\.ts$/,
        (match) => {
            const owners = moduleCatalog.filter((entry) => entry.testFiles.includes(match[1]))
            // 每份用例文件只由一个模块整份选中，其余模块按标签选择。含逻辑用例的文件同时运行逻辑入口。
            const checks = owners.length ? owners.map((entry) => 'web:' + entry.id) : ['web:full']
            return logicSpecs.includes(match[1]) ? [...checks, ...owners.map((entry) => 'logic:' + entry.id)] : checks
        },
    ],
    [/^tests\/fixtures\/|^(?:playwright\.config\.ts|vite\.config\.ts|index\.html)$/, ['web:full']],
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

// 逻辑用例在模块选择之上只保留 @logic 标签，页面用例不会被选中。
export function logicGrep(modules) {
    return '(?=.*\\s@logic(?=\\s|$))' + playwrightGrep(modules)
}

// 只排除同时满足逻辑阶段 testMatch 和 grep 的用例，开发模式仍沿用配置里的 grepInvert。
export function browserGrep(web, logic = []) {
    const include = web === 'full' ? '' : playwrightGrep(web)
    if (!logic.length) return include
    const files = logicSpecs.map((file) => escape(file + '.spec.ts')).join('|')
    const registered = '(?=.*(?:^|\\s)(?:' + files + ')(?=\\s|$))'
    return '^(?!' + registered + '.*' + logicGrep(logic) + ').*' + include
}

// Shared entries such as ChatAttachments belong to both the chat and composer.
const ownership = moduleCatalog
    .flatMap((entry) => entry.paths.map((path) => ({ path, entry })))
    .sort((a, b) => b.path.length - a.path.length)

function pathChecks(path) {
    const owner = ownership.find((item) => (item.path.endsWith('/') ? path.startsWith(item.path) : item.path === path))
    const entries = owner ? ownership.filter((item) => item.path === owner.path).map((item) => item.entry) : []
    const spec = /^tests\/([^/]+)\.spec\.ts$/.exec(path)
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
