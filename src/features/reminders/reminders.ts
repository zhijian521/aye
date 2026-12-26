import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import { t } from '../../localization'
import type { ReminderRule, Repeat } from '../../contracts/reminders'
import type { ReminderCommands, ReminderSource } from '../../shared/reminders'
import { clock, dateOf, grace, minute, nextDelivery, occurrence, reminderDate, shift } from './schedule'
import { sameRule, type ReminderStorage } from './storage'

interface LegacyAlarm {
    id: string
    name: string
    time: string
    date: string
    at: number
    enabled: boolean
    weekdays: number[]
    repeat: Repeat
    source?: string
    lead?: number
    later?: number
}
interface Options {
    storage: ReminderStorage
    sources: Readonly<Ref<ReminderSource[]>>
    device: {
        records: Readonly<Ref<LegacyAlarm[]>>
        error: Readonly<Ref<string>>
        replace: (before: LegacyAlarm[], after: LegacyAlarm[]) => Promise<void>
        now: Ref<number>
        /** 语音播报只有这一个开关，闹钟提醒和助手设置共用。 */
        inheritVoice: () => Promise<void>
        voiceEnabled: Readonly<Ref<boolean>>
        setVoice: (enabled: boolean) => boolean
    }
    navigate: (id?: string) => void
    activity: (day: string) => void
}
export interface ReminderItem {
    rule: ReminderRule
    source?: ReminderSource
    game?: LegacyAlarm
    name: string
    at?: number
    later?: boolean
}
export interface Editor {
    item?: ReminderItem
    date?: string
    quick?: boolean
}
function oldRule(a: LegacyAlarm): ReminderRule {
    return {
        id: a.source ? 'game:' + a.id : a.id,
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
        return { enabled: saved.enabled !== false, system: saved.system !== false, voice: saved.voice }
    } catch {
        return { enabled: true, system: true, voice: undefined }
    }
}

export function createReminders({ storage, sources, device, navigate, activity }: Options) {
    const { now } = device
    const { voice: legacyVoice, ...initial } = initialPreferences()
    const local = ref(initial)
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
            if (!game.source) continue
            const rule = oldRule(game)
            const at = game.enabled ? (game.later ?? game.at - rule.lead * minute) : undefined
            list.push({ rule, game, at, name: game.name, later: !!game.later })
        }
        return list.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity))
    })
    const next = computed(() => entries.value.find((x) => x.at !== undefined))
    // 写入共享开关成功后再清理旧字段。等待期间用户可能已修改其他设备设置。
    async function migrateVoice() {
        try {
            if (typeof legacyVoice !== 'boolean') return
            if (legacyVoice) await device.inheritVoice()
            const latest = readPreferences()
            if (latest.voice !== legacyVoice) return
            delete latest.voice
            localStorage.setItem(preferencesKey, JSON.stringify(latest))
        } catch {
            issue.value = t('reminders.writeFailed')
        }
    }
    void migrateVoice()
    function preferences(change: Partial<typeof prefs.value>) {
        if (change.voice !== undefined && !device.setVoice(change.voice)) {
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
            const saved = readPreferences()
            localStorage.setItem(preferencesKey, JSON.stringify({ ...saved, ...updated }))
            local.value = updated
            issue.value = ''
            if (!updated.system) permissionError.value = ''
        } catch {
            issue.value = t('reminders.writeFailed')
        }
    }
    let migrating = false
    async function migrate() {
        const records = device.records.value
        if (migrating || !storage.ready.value || !records.some((a) => !a.source)) return
        migrating = true
        try {
            await storage.write((copy) => {
                const ids = new Set(copy.rules.map((r) => r.id))
                const legacy = records.filter((a) => !a.source && !ids.has(a.id)).map(oldRule)
                return { ...copy, rules: [...copy.rules, ...legacy] }
            })
            await device.replace(
                records,
                records.filter((a) => a.source),
            )
            issue.value = ''
        } catch {
            issue.value = t('reminders.migration')
        } finally {
            migrating = false
        }
    }
    watch([storage.ready, device.records], () => void migrate(), { immediate: true })
    let scope = 0
    watch(
        storage.ready,
        () => {
            scope++
            editor.value = undefined
            fired.value = []
            previewName.value = ''
            issue.value = ''
        },
        { flush: 'sync' },
    )

    async function gameChange(item: ReminderItem, change?: Partial<LegacyAlarm>) {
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
            if (!day || !(Date.parse(day + 'T' + time) > Date.now())) throw new Error(t('reminders.invalidDate'))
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
    let checking = false
    async function tick() {
        now.value = Date.now()
        if (checking || !storage.ready.value || !prefs.value.enabled) return
        const due = entries.value.filter((item) => item.at !== undefined && item.at <= now.value)
        if (!due.length) return
        checking = true
        const activeScope = scope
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
                        if (at !== item.at || at === undefined || source?.date !== item.source?.date) continue
                        sent.set(rule.id, { id: rule.id, at, date: reminderDate(rule, source) })
                        delivered.push(item)
                    }
                    return { ...copy, sent: [...sent.values()] }
                }, false)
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
                recent.push(...games.filter((x) => x.at! >= now.value - grace || x.game!.at >= now.value))
            }
        } catch {
            issue.value = t('reminders.writeFailed')
        } finally {
            checking = false
            if (recent.length && scope === activeScope && storage.ready.value && prefs.value.enabled)
                fired.value = recent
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
        try {
            const s = index.value.get(item.rule.kind + ':' + item.rule.target)
            const current = rules.value.find((r) => r.id === item.rule.id)
            if (
                !item.game &&
                (!sameRule(current, item.rule) ||
                    s?.date !== item.source?.date ||
                    s?.minutes !== item.source?.minutes ||
                    (s?.plan &&
                        (action === 'complete' || action === 'later') &&
                        !s.plan.includes(dateOf(Date.now()))) ||
                    (item.source && (!s || s.inactive)))
            ) {
                issue.value = t('syncSettings.listChanged')
                return false
            }
            if (action === 'later') await later(item)
            else if (action === 'toggle') await toggle(item)
            else if (s && !s.inactive) {
                const error = action === 'move' ? await s.move?.(shift(dateOf(Date.now()), 1)) : await s.complete()
                if (error) throw new Error(error)
                // 待办移到明天后，提醒改为跟随新的待办日期。
                if (action === 'move' && item.rule.kind === 'task' && item.rule.date)
                    await save({ ...item.rule, date: '' }, item.rule)
            }
            issue.value = ''
            return true
        } catch (e) {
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
        migrate,
        previewName,
        preview: (item: ReminderItem) => {
            previewName.value = item.name
        },
    }
}

export type Reminders = ReturnType<typeof createReminders>
