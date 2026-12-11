export const moduleTests = {
  calendar: ['calendar'],
  todos: ['project-todos', 'project-todo-contract'],
  habits: ['habits'],
  notes: ['notes'],
  home: [],
  bookmarks: [],
  account: ['account'],
  settings: ['theme'],
  components: ['workbench'],
  shell: ['workbench'],
  fantasy: ['characters', 'earnings-ledger', 'earnings-workbench', 'economy', 'fantasy-tools', 'goals', 'overview', 'recognition'],
  localization: ['localization'],
}

const integrationTests = ['home-tasks', 'home-notes']
const fullChecks = ['web:full', 'server', 'windows']
const rules = [
  [/^(?:docs\/|(?:AGENTS|README)\.md$|server\/README\.md$)/, []],
  [/^src\/features\/project-todos\/calendar\//, ['web:calendar']],
  [/^src\/features\/project-todos\/habits\//, ['web:habits']],
  [/^src\/features\/project-todos\/ProjectSyncSettings\.vue$/, ['web:todos', 'web:habits', 'web:notes', 'web:bookmarks', 'web:account']],
  [/^src\/features\/project-todos\/use-today-tasks\.ts$/, ['web:home-tasks']],
  [/^src\/features\/project-todos\/(?:ProjectBoard|ProjectColumn|ProjectTaskRow|TodoCardGrid)\.vue$/, ['web:todos']],
  [/^src\/features\/project-todos\/(?:ProjectTodosPage|TaskCaptureDialog|TodoEditorDialog|TaskAgenda)\.vue$/, ['web:todos', 'web:calendar', 'web:home-tasks']],
  [/^src\/features\/project-todos\/[^/]+\.vue$/, ['web:todos', 'web:calendar']],
  [/^src\/features\/project-todos\//, ['web:todos', 'web:calendar', 'web:home-tasks']],
  [/^src\/features\/notes\/(?:notes-(?:data|storage|sync|workspace)|note-title)\.ts$/, ['web:notes', 'web:home-notes']],
  [/^src\/features\/notes\//, ['web:notes']],
  [/^src\/features\/workbench\/(?:[Bb]ookmark|SortableBookmark|use-bookmarks)/, ['web:bookmarks']],
  [/^src\/features\/workbench\//, ['web:home', 'web:bookmarks']],
  [/^src\/features\/account\/(?:account|service-errors)\.ts$/, ['web:full']],
  [/^src\/features\/account\//, ['web:account']],
  [/^src\/features\/settings\/(?:search-preferences|SearchEngineSettings)/, ['web:settings', 'web:home']],
  [/^src\/features\/settings\/theme-(?:catalog|preferences)\.ts$/, ['web:full']],
  [/^src\/features\/settings\//, ['web:settings', 'web:localization']],
  [/^src\/features\/components\//, ['web:components']],
  [/^src\/features\/agent\//, ['web:shell']],
  [/^(?:src\/features\/fantasy-assistant\/|public\/game\/)/, ['web:fantasy']],
  [/^src\/localization\/messages\/todos\//, ['web:todos', 'web:calendar', 'web:home-tasks']],
  [/^src\/localization\/messages\/(calendar|habits|notes|settings)\//, match => [`web:${match[1]}`]],
  [/^src\/localization\/messages\/workbench\//, ['web:home', 'web:bookmarks']],
  [/^src\/localization\/messages\/(?:account|admin)\//, ['web:account', 'web:localization']],
  [/^src\/localization\/messages\/component-(?:catalog|patterns|previews)\//, ['web:components', 'web:localization']],
  [/^src\/localization\/messages\/fantasy-assistant\//, ['web:fantasy', 'web:localization']],
  [/^src\/localization\//, ['web:full']],
  [/^src\/contracts\/project-todos\.ts$|^server\/tests\/fixtures\/project-todo-commands\.json$/, ['web:todos', 'web:calendar', 'web:home-tasks', 'server']],
  [/^src\/contracts\/habits\.ts$/, ['web:habits', 'server']],
  [/^src\/contracts\/notes\.ts$/, ['web:notes', 'web:home-notes', 'server']],
  [/^src\/contracts\/bookmarks\.ts$/, ['web:bookmarks', 'server']],
  [/^src\/contracts\//, fullChecks],
  [/^(?:src\/desktop\/|src-tauri\/)/, ['web:full', 'windows']],
  [/^src\/(?:app|ui)\//, ['web:full']],
  [/^server\/src\/modules\/project-todos\/routes\.ts$/, ['server', 'web:todos', 'web:calendar', 'web:home-tasks']],
  [/^server\/src\/modules\/notes\/routes\.ts$/, ['server', 'web:notes', 'web:home-notes']],
  [/^server\/src\/modules\/(habits|bookmarks)\/routes\.ts$/, match => ['server', `web:${match[1]}`]],
  [/^server\/src\/modules\/(?:account|admin)\//, ['server', 'web:full']],
  [/^server\/src\/(?:app|db|main|security|platform\/(?:config|migrations))\.ts$|^server\/migrations\//, ['server', 'web:full']],
  [/^server\//, ['server']],
  [/^(?:tests\/task-dates\.spec\.ts|playwright\.dates\.config\.ts)$/, ['web:calendar', 'web:todos', 'web:home-tasks']],
  [/^tests\/workbench-home\.spec\.ts$/, ['web:home', 'web:bookmarks']],
  [/^\.github\/workflows\/|^scripts\/test(?:-scopes)?\.mjs$|^tests\/test-scopes\.test\.mjs$/, fullChecks],
  [/^tests\/(architecture\.test\.mjs|localization\.test\.mjs|tsconfig\.workbench\.json)$/, ['source']],
  [/^tests\/package(?:-consumer\.ts|\.test\.mjs)$|^tests\/tsconfig\.json$|^vite\.lib\.config\.ts$|^style\.css\.d\.ts$/, ['package']],
  [/^tests\/([^/]+)\.spec\.ts$/, match => {
    const owners = Object.entries(moduleTests).filter(([, files]) => files.includes(match[1]))
    return owners.length ? owners.map(([name]) => `web:${name}`) : ['web:full']
  }],
  [/^tests\/fixtures\/|^(?:playwright\.config\.ts|vite\.config\.ts|index\.html)$/, ['web:full']],
]

export function playwrightGrep(modules) {
  const terms = new Set(['test-environment\\.spec\\.ts'])
  for (const name of modules) {
    if (!Object.hasOwn(moduleTests, name) && !integrationTests.includes(name)) throw new Error(`未知模块 ${name}`)
    for (const file of moduleTests[name] ?? []) terms.add(`${file}\\.spec\\.ts`)
    terms.add(`@${name}`)
  }
  return `(?:^|\\s)(?:${[...terms].join('|')})(?=\\s|$)`
}

export function selectChecks(paths) {
  const reasons = [...new Set(paths)].sort().map(path => {
    for (const [pattern, checks] of rules) {
      const match = pattern.exec(path)
      if (match) return { path, checks: typeof checks === 'function' ? checks(match) : checks }
    }
    return { path, checks: fullChecks, unknown: true }
  })
  const selected = new Set(reasons.flatMap(reason => reason.checks))
  const web = selected.has('web:full') ? 'full' : [...selected].filter(name => name.startsWith('web:')).map(name => name.slice(4)).sort()
  return {
    reasons,
    web,
    source: web !== 'full' && (selected.has('source') || web.length > 0),
    package: selected.has('package'),
    server: selected.has('server'),
    windows: selected.has('windows'),
  }
}
