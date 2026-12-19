export const moduleTests = {
  calendar: ['calendar'],
  todos: ['project-todos', 'project-todo-contract'],
  'todo-agenda': [],
  habits: ['habits', 'habit-contract'],
  notes: ['notes', 'note-catalog'],
  home: [],
  'home-tasks': [],
  'home-notes': [],
  bookmarks: [],
  account: [],
  admin: [],
  settings: ['theme'],
  components: [],
  agent: ['agent'],
  shell: [],
  fantasy: ['characters', 'earnings-ledger', 'earnings-workbench', 'economy', 'fantasy-tools', 'goals', 'overview', 'recognition'],
  localization: ['localization'],
}

const fullChecks = ['web:full', 'server', 'windows']
const rules = [
  [/^src\/(?:shared|desktop)\/workspace\.ts$|^src-tauri\/src\/workspace(?:\.rs|\/)/, ['web:full', 'windows']],
  [/^(?:docs\/|(?:AGENTS|README)\.md$|server\/README\.md$)/, []],
  [/^src\/features\/project-todos\/calendar\//, ['web:calendar']],
  [/^src\/features\/project-todos\/habits\//, ['web:habits']],
  [/^src\/features\/project-todos\/(?:ProjectSyncSettings|WorkspaceSettings)\.vue$/, ['web:todos', 'web:habits', 'web:notes', 'web:bookmarks', 'web:account']],
  [/^src\/features\/project-todos\/use-today-tasks\.ts$/, ['web:home-tasks']],
  [/^src\/features\/project-todos\/task-planning\.ts$/, ['web:calendar', 'web:todos', 'web:home-tasks', 'web:habits', 'web:todo-agenda']],
  [/^src\/features\/project-todos\/local-todo-storage\.ts$/, ['web:calendar', 'web:todos', 'web:home-tasks', 'web:habits']],
  [/^src\/features\/project-todos\/(?:ProjectBoard|ProjectColumn|ProjectTaskRow)\.vue$/, ['web:todos']],
  [/^src\/features\/project-todos\/TodoCardGrid\.vue$/, ['web:todo-agenda', 'web:habits']],
  [/^src\/features\/project-todos\/TaskAgenda\.vue$/, ['web:todo-agenda', 'web:home-tasks']],
  [/^src\/features\/project-todos\/TaskDeleteButton\.vue$/, ['web:todo-agenda']],
  [/^src\/features\/project-todos\/(?:ProjectTodosPage|TaskCaptureDialog|TodoEditorDialog)\.vue$/, ['web:todos', 'web:calendar', 'web:home-tasks']],
  [/^src\/features\/project-todos\/[^/]+\.vue$/, ['web:todos', 'web:calendar']],
  [/^src\/features\/project-todos\//, ['web:todos', 'web:calendar', 'web:home-tasks']],
  [/^src\/features\/notes\/(?:notes-(?:data|storage|sync|workspace)|note-title)\.ts$/, ['web:notes', 'web:home-notes']],
  [/^src\/features\/notes\//, ['web:notes']],
  [/^src\/shared\/markdown\//, ['web:notes', 'web:agent']],
  [/^src\/shared\/chat\//, ['web:agent']],
  [/^src\/features\/workbench\/(?:[Bb]ookmark|SortableBookmark|use-bookmarks)/, ['web:bookmarks']],
  [/^src\/features\/workbench\/(?:WorkbenchDashboard\.vue|dashboard\.css|home\.ts)$/, ['web:home', 'web:home-tasks', 'web:home-notes', 'web:bookmarks', 'web:shell']],
  [/^src\/features\/workbench\/HomeComposer\.vue$/, ['web:home', 'web:agent', 'web:settings', 'web:home-notes', 'web:home-tasks', 'web:bookmarks']],
  [/^src\/features\/workbench\//, ['web:home', 'web:bookmarks']],
  [/^src\/features\/account\/(?:account|session|service-errors)\.ts$/, ['web:full']],
  [/^src\/features\/account\/(?:admin\/|AdminPanel\.vue$)/, ['web:admin']],
  [/^src\/features\/account\/ServiceSettings\.vue$/, ['web:account', 'web:settings']],
  [/^src\/features\/account\//, ['web:account']],
  [/^src\/features\/settings\/(?:search-preferences\.ts|SearchEngineSettings\.vue)$/, ['web:settings', 'web:home']],
  [/^src\/features\/settings\/theme-(?:catalog|preferences|colors|art|appearance)\.ts$/, ['web:full']],
  [/^src\/features\/settings\/LanguageSettings\.vue$/, ['web:settings', 'web:localization']],
  [/^src\/features\/settings\//, ['web:settings']],
  [/^src\/features\/components\//, ['web:components']],
  [/^src\/features\/agent\/(?:(?:AgentShortcuts|AgentSectionActions|(?:Chat|Project)?SessionLinks)\.vue|project-work\.ts|sidebar-actions\.css|workspace-icons\.ts)$/, ['web:agent', 'web:shell']],
  [/^src\/features\/agent\/(?:AgentRouting\.vue|project-directory\.ts)$/, ['web:agent', 'windows']],
  [/^src\/features\/agent\//, ['web:agent']],
  [/^src\/features\/fantasy-assistant\/recognition\/fengyao-maps\.json$/, ['web:fantasy', 'windows']],
  [/^(?:src\/features\/fantasy-assistant\/|public\/game\/)/, ['web:fantasy']],
  [/^tools\/chat-ocr\//, ['windows']],
  [/^src\/localization\/messages\/todos\//, ['web:todos', 'web:calendar', 'web:home-tasks']],
  [/^src\/localization\/messages\/(calendar|habits|notes|settings)\//, match => [`web:${match[1]}`]],
  [/^src\/localization\/messages\/workbench\//, ['web:home', 'web:bookmarks']],
  [/^src\/localization\/messages\/account\//, ['web:account', 'web:settings']],
  [/^src\/localization\/messages\/admin\//, ['web:admin']],
  [/^src\/localization\/messages\/agent\//, ['web:agent']],
  [/^src\/localization\/messages\/component-(?:catalog|patterns|previews)\//, ['web:components']],
  [/^src\/localization\/messages\/fantasy-assistant\//, ['web:fantasy', 'web:localization']],
  [/^src\/localization\/pagination\.ts$/, ['web:admin', 'web:components']],
  [/^src\/localization\//, ['web:full']],
  [/^src\/contracts\/(?:project-todos|todo-exchange)\.ts$|^server\/tests\/fixtures\/project-todo-commands\.json$/, ['web:todos', 'web:calendar', 'web:home-tasks', 'server']],
  [/^src\/contracts\/habits\.ts$|^server\/tests\/(?:fixtures\/habit-delta\.json|habit-contract\.test\.mjs)$/, ['web:habits', 'server']],
  [/^src\/contracts\/notes\.ts$/, ['web:notes', 'web:home-notes', 'server']],
  [/^src\/contracts\/bookmarks\.ts$/, ['web:bookmarks', 'server']],
  [/^src\/(?:contracts|desktop)\/agent-(?:chat|engine|projects|provider)\.ts$/, ['web:agent', 'windows']],
  [/^src-tauri\/src\/agent(?:\.rs$|\/)/, ['web:agent', 'windows']],
  [/^src\/contracts\//, fullChecks],
  [/^(?:src\/desktop\/|src-tauri\/)/, ['web:full', 'windows']],
  [/^src\/(?:app|ui)\//, ['web:full']],
  [/^server\/src\/modules\/project-todos\//, ['server', 'web:todos', 'web:calendar', 'web:home-tasks']],
  [/^server\/src\/modules\/notes\//, ['server', 'web:notes', 'web:home-notes']],
  [/^server\/src\/modules\/habits\//, ['server', 'web:habits']],
  [/^server\/src\/modules\/agent-providers\//, ['server', 'web:agent']],
  [/^server\/src\/modules\/bookmarks\//, ['server', 'web:bookmarks']],
  [/^server\/src\/modules\/admin\/routes\.ts$/, ['server', 'web:admin', 'web:account']],
  [/^server\/src\/modules\/(?:account|admin)\//, ['server', 'web:full']],
  [/^server\/src\/(?:app|db|main|security|platform\/(?:config|migrations))\.ts$|^server\/migrations\//, ['server', 'web:full']],
  [/^server\//, ['server']],
  [/^(?:tests\/task-dates\.spec\.ts|playwright\.dates\.config\.ts)$/, ['web:calendar', 'web:todos', 'web:home-tasks', 'web:todo-agenda']],
  [/^playwright\.notes\.config\.ts$/, ['web:notes']],
  [/^tests\/account\.spec\.ts$/, ['web:account', 'web:admin', 'web:settings']],
  [/^tests\/localization\.spec\.ts$/, ['web:full']],
  [/^tests\/workbench-home\.spec\.ts$/, ['web:home', 'web:home-tasks', 'web:home-notes', 'web:todo-agenda', 'web:bookmarks', 'web:settings']],
  [/^tests\/theme\.spec\.ts$/, ['web:settings', 'web:agent', 'web:components', 'web:home', 'web:notes']],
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
    if (!Object.hasOwn(moduleTests, name)) throw new Error(`未知模块 ${name}`)
    for (const file of moduleTests[name]) terms.add(`${file}\\.spec\\.ts`)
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
