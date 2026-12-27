import common from './common/zh-CN.json' with { type: 'json' }
import shell from './shell/zh-CN.json' with { type: 'json' }
import settings from './settings/zh-CN.json' with { type: 'json' }
import account from './account/zh-CN.json' with { type: 'json' }
import admin from './admin/zh-CN.json' with { type: 'json' }
import workbench from './workbench/zh-CN.json' with { type: 'json' }
import todos from './todos/zh-CN.json' with { type: 'json' }
import calendar from './calendar/zh-CN.json' with { type: 'json' }
import reminders from './reminders/zh-CN.json' with { type: 'json' }
import habits from './habits/zh-CN.json' with { type: 'json' }
import notes from './notes/zh-CN.json' with { type: 'json' }
import agent from './agent/zh-CN.json' with { type: 'json' }
import fantasyAssistant from './fantasy-assistant/zh-CN.json' with { type: 'json' }
import componentCatalog from './component-catalog/zh-CN.json' with { type: 'json' }
import componentPreviews from './component-previews/zh-CN.json' with { type: 'json' }
import componentPatterns from './component-patterns/zh-CN.json' with { type: 'json' }

export default {
    ...common,
    ...shell,
    ...settings,
    ...account,
    ...admin,
    ...workbench,
    ...todos,
    ...calendar,
    ...habits,
    ...reminders,
    ...notes,
    ...agent,
    ...fantasyAssistant,
    ...componentCatalog,
    ...componentPreviews,
    ...componentPatterns,
}
