import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { t } from '../../localization'
import type { ReminderRule } from '../../contracts/reminders'
import type { ActivityReminder, ReminderCommands, ReminderSource } from '../../shared/reminders'
import { clock, dateOf, grace, minute, nextDelivery, occurrence, reminderDate, shift } from './schedule'
import { localTimestamp } from '../../shared/calendar-date'
import { sameRule, type ReminderStorage } from './storage'

interface Options {
    storage: ReminderStorage
    sources: Readonly<Ref<ReminderSource[]>>
    device: {
        records: Readonly<Ref<ActivityReminder[]>>
        error: Readonly<Ref<string>>
        replace: (before: ActivityReminder[], after: ActivityReminder[]) => Promise<void>
        now: Ref<number>
        /** 语音播报只有这一个开关，闹钟提醒和助手设置共用。 */
        voiceEnabled: Readonly<Ref<boolean>>
        setVoice: (enabled: boolean) => Promise<boolean>
    }
    navigate: (id?: string) => void
    activity: (day: string) => void
}
export interface ReminderItem {
    rule: ReminderRule
    source?: ReminderSource
    game?: ActivityReminder
    name: string
    at?: number
    later?: boolean
}
export interface Editor {
    item?: ReminderItem
    date?: string
    quick?: boolean
}
function activityRule(a: ActivityReminder): ReminderRule {
    return {
        id: 'game:' + a.id,
        name: a.name,
        enabled: a.enabled,
        kind: 'alarm',
        target: '',
        date: a.date,
        time: a.time,
        weekdays: a.weekdays,
        repeat: a.repeat,
        zone: 'beijing',
        lead: a.lead ?? 5,
        start: a.at,
    }
}
const preferencesKey = 'aye.reminders.device.v1'
function readPreferences() {
    try {
        return JSON.parse(localStorage.getItem(preferencesKey) || '{}') ?? {}
    } catch (error) {
        if (error instanceof SyntaxError) return {}
        throw error
    }
}
function initialPreferences() {
    try {
        const saved = readPreferences()
        return { enabled: saved.enabled !== false, system: saved.system !== false }
    } catch {
        return { enabled: true, system: true }
    }
}

export function createReminders({ storage, sources, device, navigate, activity }: Options) {
    const { now } = device
    const local = ref(initialPreferences())
    const prefs = computed(() => ({ ...local.value, voice: device.voiceEnabled.value }))
    const editor = shallowRef<Editor>()
    const issue = ref('')
    const permissionError = ref('')
    const previewName = ref('')
    const fired = shallowRef<ReminderItem[]>([])
    const index = computed(() => new Map(sources.value.map((s) => [s.kind + ':' + s.id, s])))
    const saved = computed(() => new Map(storage.data.value.sent?.map((d) => [d.id, d])))
    const rules = computed(() => storage.data.value.rules)
    const linked = computed(
        () => new Map(rules.value.filter((r) => r.enabled).map((r) => [r.kind + ':' + r.target, r])),
    )
    const entries = computed(() => {
        const list: ReminderItem[] = []
        for (const rule of rules.value) {
            const source = index.value.get(rule.kind + ':' + rule.target)
            const date = reminderDate(rule, source)
            if (rule.kind !== 'alarm' && (!source || source.inactive || (rule.kind === 'task' && !date))) continue
            const delivery = saved.value.get(rule.id)
            const at = nextDelivery(rule, now.value, delivery, source)
            list.push({
                rule,
                source,
                at,
                name: source?.name || rule.name || t('fantasy.alarms.unnamed'),
                later: !!at && at === delivery?.snooze,
            })
        }
        for (const game of device.records.value) {
            const rule = activityRule(game)
            const at = game.enabled ? (game.later ?? game.at - rule.lead * minute) : undefined
            list.push({ rule, game, at, name: game.name, later: !!game.later })
        }
        return list.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity))
    })
    const next = computed(() => entries.value.find((x) => x.at !== undefined))
    async function preferences(change: Partial<typeof prefs.value>) {
        if (change.voice !== undefined && !(await device.setVoice(change.voice))) {
            issue.value = t('reminders.writeFailed')
            return
        }
        const { voice: _voice, ...rest } = change
        if (!Object.keys(rest).length) {
            issue.value = ''
            return
        }
        const updated = { ...local.value, ...rest }
        try {
            localStorage.setItem(preferencesKey, JSON.stringify(updated))
            local.value = updated
            issue.value = ''
            if (!updated.system) permissionError.value = ''
        } catch {
            issue.value = t('reminders.writeFailed')
        }
    }
    let scope: { checking: boolean } | undefined = { checking: false }
    onScopeDispose(() => {
        scope = undefined
    })
    watch(
        storage.ready,
        () => {
            scope = { checking: false }
            editor.value = undefined
            fired.value = []
            previewName.value = ''
            issue.value = ''
        },
        { flush: 'sync' },
    )

    async function gameChange(
        item: ReminderItem,
        change?: Partial<Pick<ActivityReminder, 'lead' | 'enabled' | 'later'>>,
    ) {
        const before = device.records.value
        const game = item.game
        if (!game || !before.includes(game)) throw new Error(t('todos.sessionChanged'))
        await device.replace(
            before,
            before.flatMap((a) => (a !== game ? [a] : change ? [{ ...a, ...change }] : [])),
        )
    }
    function ensureCurrent(rules: ReminderRule[], id: string, original?: ReminderRule) {
        if (
            !sameRule(
                rules.find((r) => r.id === id),
                original,
            )
        )
            throw new Error(t('syncSettings.listChanged'))
    }
    async function save(rule: ReminderRule, original?: ReminderRule, check?: (rules: ReminderRule[]) => boolean) {
        await storage.write((copy) => {
            if (check && !check(copy.rules)) return copy
            ensureCurrent(copy.rules, rule.id, original)
            return {
                ...copy,
                rules: [...copy.rules.filter((r) => r.id !== rule.id), rule],
                sent: copy.sent?.filter((d) => d.id !== rule.id),
            }
        })
        now.value = Date.now()
        issue.value = ''
    }
    async function remove(item: ReminderItem) {
        if (item.game) return gameChange(item)
        const id = item.rule.id
        await storage.write((copy) => {
            ensureCurrent(copy.rules, id, item.rule)
            return {
                ...copy,
                rules: copy.rules.filter((r) => r.id !== id),
                sent: copy.sent?.filter((d) => d.id !== id),
            }
        })
        issue.value = ''
    }
    async function toggle(item: ReminderItem) {
        const enabled = !item.rule.enabled || item.at === undefined
        if (item.game) {
            if (enabled && item.game.at <= Date.now()) return
            return gameChange(item, { enabled, later: undefined })
        }
        if (enabled && item.rule.repeat === 'once' && !occurrence({ ...item.rule, enabled }, Date.now(), item.source)) {
            editor.value = { item }
            return
        }
        await save({ ...item.rule, enabled, start: Date.now() }, item.rule)
    }

    /** 待办提醒的 `date` 为空表示跟随待办日期；习惯提醒没有日期。 */
    async function link(
        kind: 'task' | 'habit',
        target: string,
        time: string,
        prior = '',
        date = '',
        priorDate = '',
        check?: () => boolean,
    ) {
        const existing = rules.value.find((r) => r.kind === kind && r.target === target)
        const current = existing?.enabled ? existing : undefined
        if (!time) {
            if (!current) return
            if (current.time !== prior || current.date !== priorDate) throw new Error(t('syncSettings.listChanged'))
            await remove({ rule: current, name: '' })
            return
        }
        if (current?.time === time && current.date === date) return
        // 新增、删除和停用涉及整条规则。只有双方都在修改原提醒时才能逐字段合并。
        if (!!current !== !!prior) throw new Error(t('syncSettings.listChanged'))
        if (current) {
            const merge = (before: string, local: string, latest: string) => {
                if (local === before) return latest
                if (latest === before || latest === local) return local
                throw new Error(t('syncSettings.listChanged'))
            }
            time = merge(prior, time, current.time)
            date = merge(priorDate, date, current.date)
            if (time === current.time && date === current.date) return
        }
        if (kind === 'task') {
            const day = date || index.value.get('task:' + target)?.date
            if (!day || !(localTimestamp(day, time) > Date.now())) throw new Error(t('reminders.invalidDate'))
        }
        await save(
            {
                id: existing?.id ?? kind + ':' + target,
                kind,
                target,
                time,
                name: '',
                date: kind === 'task' ? date : '',
                repeat: kind === 'task' ? 'once' : 'daily',
                weekdays: [],
                enabled: true,
                start: Date.now(),
                lead: 0,
                zone: 'local',
            },
            existing,
            check,
        )
    }

    const commands: ReminderCommands = {
        time: (kind, id) => linked.value.get(kind + ':' + id)?.time ?? '',
        date: (kind, id) => linked.value.get(kind + ':' + id)?.date ?? '',
        link,
        create: (date) => {
            editor.value = { date }
        },
        manage(id) {
            navigate()
            const item = id && entries.value.find((x) => x.rule.id === id)
            if (item) editor.value = { item }
        },
        reportFailure() {
            issue.value = t('reminders.savedNoReminder')
        },
        upcoming() {
            const item = next.value
            if (!prefs.value.enabled || !item?.at || dateOf(item.at) !== dateOf(now.value)) return
            return { name: item.name, time: clock(item.at) }
        },
        daily(date) {
            const midnight = Date.parse(date + 'T00:00:00')
            const plans = sources.value.flatMap(({ id, name, plan }) =>
                plan?.includes(date)
                    ? [
                          {
                              id: 'plan:' + id,
                              name,
                              time: commands.time('habit', id),
                              open: () => plan.open(date),
                          },
                      ]
                    : [],
            )
            return [
                ...plans,
                ...entries.value.flatMap((item) => {
                    if (item.source?.plan || item.rule.kind === 'task' || !item.at) return []
                    const at = item.at >= midnight ? item.at : occurrence(item.rule, midnight, item.source)
                    return at && dateOf(at) === date ? [{ id: item.rule.id, name: item.name, time: clock(at) }] : []
                }),
            ].sort((a, b) => a.time.localeCompare(b.time))
        },
    }
    function matchesSource(item: ReminderItem, source?: ReminderSource) {
        if (!item.source) return !source
        if (!source || source.inactive || source.date !== item.source.date || source.minutes !== item.source.minutes)
            return false
        // 气泡可能跨过午夜仍可点击。昨天的提示不能替今天打卡。
        return source.kind !== 'habit' || item.at === undefined || dateOf(item.at) >= dateOf(Date.now())
    }
    async function tick() {
        const activeScope = scope
        if (!activeScope) return
        now.value = Date.now()
        if (activeScope.checking || !storage.ready.value || !prefs.value.enabled) return
        const due = entries.value.filter((item) => item.at !== undefined && item.at <= now.value)
        if (!due.length) return
        activeScope.checking = true
        const recent: ReminderItem[] = []
        try {
            const personal = due.filter((x) => !x.game)
            if (personal.length) {
                const delivered: ReminderItem[] = []
                await storage.write((copy) => {
                    delivered.length = 0
                    const sent = new Map(copy.sent?.map((d) => [d.id, d]))
                    for (const item of personal) {
                        const rule = copy.rules.find((r) => r.id === item.rule.id)
                        if (!rule || !sameRule(rule, item.rule)) continue
                        const source = index.value.get(rule.kind + ':' + rule.target)
                        const at = nextDelivery(rule, now.value, sent.get(rule.id), source)
                        if (at !== item.at || at === undefined || !matchesSource(item, source)) continue
                        sent.set(rule.id, { id: rule.id, at, date: reminderDate(rule, source) })
                        delivered.push(item)
                    }
                    return { ...copy, sent: [...sent.values()] }
                }, false)
                if (scope !== activeScope) return
                recent.push(...delivered)
            }
            const games = due.filter((x) => x.game && device.records.value.includes(x.game))
            if (games.length) {
                const before = device.records.value
                await device.replace(
                    before,
                    before.map((a) =>
                        games.some((x) => x.game === a) ? { ...a, enabled: false, later: undefined } : a,
                    ),
                )
                recent.push(...games)
            }
        } catch {
            if (scope === activeScope) issue.value = t('reminders.writeFailed')
        } finally {
            activeScope.checking = false
            if (recent.length && scope === activeScope && storage.ready.value && prefs.value.enabled) {
                // 落盘期间可能已经完成待办、打卡或改期，通知前再核对当前来源。
                const deliveredAt = Date.now()
                const valid = recent.filter((item) => {
                    if (item.at === undefined) return false
                    const scheduled = item.game?.at ?? item.at + (item.later ? 0 : item.rule.lead * minute)
                    if (item.at < deliveredAt - grace && scheduled < deliveredAt) return false
                    if (item.game) return true
                    const { rule } = item
                    return (
                        sameRule(
                            rules.value.find((r) => r.id === rule.id),
                            rule,
                        ) && matchesSource(item, index.value.get(rule.kind + ':' + rule.target))
                    )
                })
                if (valid.length) fired.value = valid
            }
        }
    }
    async function later(item: ReminderItem) {
        const at = Date.now() + (item.source ? 10 : 5) * minute
        if (item.game) {
            const game = device.records.value.find((x) => x.id === item.game?.id)
            if (game) await gameChange({ ...item, game }, { enabled: true, later: at })
            return
        }
        await storage.write(
            (copy) => ({
                ...copy,
                sent: copy.sent?.map((d) => (d.id === item.rule.id && d.at === item.at ? { ...d, snooze: at } : d)),
            }),
            false,
        )
    }
    async function act(item: ReminderItem, action: 'later' | 'complete' | 'move' | 'toggle') {
        const activeScope = scope
        if (!activeScope) return false
        try {
            const s = index.value.get(item.rule.kind + ':' + item.rule.target)
            const current = rules.value.find((r) => r.id === item.rule.id)
            if (
                !item.game &&
                (!sameRule(current, item.rule) ||
                    !matchesSource(item, s) ||
                    (s?.plan && (action === 'complete' || action === 'later') && !s.plan.includes(dateOf(Date.now()))))
            ) {
                issue.value = t('syncSettings.listChanged')
                return false
            }
            if (action === 'later') await later(item)
            else if (action === 'toggle') await toggle(item)
            else if (s && !s.inactive) {
                const error = action === 'move' ? await s.move?.(shift(dateOf(Date.now()), 1)) : await s.complete()
                if (scope !== activeScope) return false
                if (error) throw new Error(error)
                // 待办移到明天后，提醒改为跟随新的待办日期。
                if (action === 'move' && item.rule.kind === 'task' && item.rule.date)
                    await save({ ...item.rule, date: '' }, item.rule)
            }
            if (scope !== activeScope) return false
            issue.value = ''
            return true
        } catch (e) {
            if (scope !== activeScope) return false
            issue.value =
                storage.error.value ||
                ((action === 'complete' || action === 'move') && e instanceof Error && e.message) ||
                t('reminders.writeFailed')
            return false
        }
    }
    return {
        storage,
        now,
        editor,
        commands,
        entries,
        next,
        prefs,
        preferences,
        issue,
        permissionError,
        fired,
        tick,
        link,
        save,
        remove,
        act,
        gameChange,
        gameError: device.error,
        activity,
        previewName,
        preview: (item: ReminderItem) => {
            previewName.value = item.name
        },
    }
}

export type Reminders = ReturnType<typeof createReminders>
