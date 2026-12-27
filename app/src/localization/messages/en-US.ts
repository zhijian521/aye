import common from './common/en-US.json' with { type: 'json' }
import shell from './shell/en-US.json' with { type: 'json' }
import settings from './settings/en-US.json' with { type: 'json' }
import account from './account/en-US.json' with { type: 'json' }
import admin from './admin/en-US.json' with { type: 'json' }
import workbench from './workbench/en-US.json' with { type: 'json' }
import todos from './todos/en-US.json' with { type: 'json' }
import calendar from './calendar/en-US.json' with { type: 'json' }
import reminders from './reminders/en-US.json' with { type: 'json' }
import habits from './habits/en-US.json' with { type: 'json' }
import notes from './notes/en-US.json' with { type: 'json' }
import agent from './agent/en-US.json' with { type: 'json' }
import fantasyAssistant from './fantasy-assistant/en-US.json' with { type: 'json' }
import componentCatalog from './component-catalog/en-US.json' with { type: 'json' }
import componentPreviews from './component-previews/en-US.json' with { type: 'json' }
import componentPatterns from './component-patterns/en-US.json' with { type: 'json' }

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
