import { expect, test } from '@playwright/test'
import { effectScope, ref, shallowRef } from 'vue'
import type { ReminderRule } from '../../app/src/contracts/reminders'
import { clock, dateOf, nextDelivery, validRule } from '../../app/src/features/reminders/schedule'
import { createReminders } from '../../app/src/features/reminders/reminders'
import type { ReminderData, ReminderStorage } from '../../app/src/features/reminders/storage'
import type { ReminderSource } from '../../app/src/shared/reminders'

test(
    'Beijing repeat handles a lead across midnight, an overdue wake and delivery deduplication',
    { tag: ['@reminders', '@logic'] },
    () => {
        const now = Date.parse('2027-05-01T15:59:00Z')
        const rule: ReminderRule = {
            id: 'legacy',
            name: '',
            zone: 'beijing',
            enabled: true,
            repeat: 'daily',
            time: '00:01',
            lead: 15,
            weekdays: [],
            date: '',
            kind: 'alarm',
            target: '',
            start: now,
        }
        const at = Date.parse('2027-05-01T15:46:00Z')
        expect(nextDelivery(rule, now)).toBe(at)
        expect(nextDelivery(rule, now, { at })).toBe(at + 86400000)
        expect(nextDelivery(rule, now + 3600000)).toBe(at + 86400000)
    },
)

test(
    'weekly delivery uses the Beijing weekday even when the lead is on Saturday',
    { tag: ['@reminders', '@logic'] },
    () => {
        const at = Date.parse('2027-05-01T15:46:00Z')
        const weekly: ReminderRule = {
            id: 'weekly',
            name: '',
            kind: 'alarm',
            target: '',
            start: at,
            zone: 'beijing',
            enabled: true,
            repeat: 'weekly',
            weekdays: [0],
            time: '00:01',
            lead: 15,
            date: '',
        }
        expect(nextDelivery(weekly, at)).toBe(at)
        expect(nextDelivery(weekly, at, { at })).toBe(at + 7 * 86400000)
        expect(nextDelivery({ ...weekly, enabled: false }, at, { at, snooze: at + 1 })).toBeUndefined()
    },
)

test(
    'local once-only delivery includes exactly five minutes of grace and ignores missing sources',
    { tag: ['@reminders', '@logic'] },
    () => {
        const at = new Date(2027, 4, 1, 12).getTime()
        const rule: ReminderRule = {
            id: 'once',
            name: '',
            kind: 'alarm',
            target: '',
            start: at,
            zone: 'local',
            enabled: true,
            repeat: 'once',
            weekdays: [],
            time: '12:00',
            lead: 0,
            date: '2027-05-01',
        }
        expect(nextDelivery(rule, at + 300000)).toBe(at)
        expect(nextDelivery(rule, at + 300001)).toBeUndefined()
        expect(nextDelivery(rule, at, { at })).toBeUndefined()
        expect(nextDelivery({ ...rule, kind: 'task', date: '', target: 'missing' }, at)).toBeUndefined()
    },
)

test(
    'a task reminder uses its own date when set and the task date otherwise',
    { tag: ['@reminders', '@logic'] },
    () => {
        const now = Date.parse('2027-05-01T04:00:00Z')
        const rule: ReminderRule = {
            id: 'task:t1',
            kind: 'task',
            target: 't1',
            name: '',
            time: '09:30',
            date: '',
            repeat: 'once',
            weekdays: [],
            lead: 0,
            zone: 'local',
            enabled: true,
            start: 0,
        }
        const source = {
            kind: 'task' as const,
            id: 't1',
            name: '',
            date: '2027-05-02',
            inactive: false,
            complete: async () => '',
        }
        const own = { ...rule, date: '2027-05-03' }
        const earlier = { ...rule, date: '2027-04-30' }
        expect(validRule(rule)).toBe(true)
        expect(validRule(own)).toBe(true)
        expect(validRule({ ...rule, date: '2027-02-30' })).toBe(false)
        expect(validRule({ ...rule, kind: 'habit', repeat: 'daily', date: '2027-05-03' })).toBe(false)
        // 没有单独日期：跟随待办日期；单独设置后以设置为准，过去的日期不再提醒。
        expect(nextDelivery(rule, now, undefined, source)).toBe(Date.parse('2027-05-02T09:30:00+08:00'))
        expect(nextDelivery(own, now, undefined, source)).toBe(Date.parse('2027-05-03T09:30:00+08:00'))
        expect(nextDelivery(earlier, now, undefined, source)).toBeUndefined()
        // 待办改期后，之前那一天的发送记录不再阻止提醒。
        const sent = { at: Date.parse('2027-05-02T09:30:00+08:00'), date: '2027-05-02' }
        const later = Date.parse('2027-05-03T04:00:00Z')
        expect(nextDelivery(rule, later, sent, source)).toBeUndefined()
        expect(nextDelivery(rule, later, sent, { ...source, date: '2027-05-04' })).toBe(
            Date.parse('2027-05-04T09:30:00+08:00'),
        )
        expect(nextDelivery(own, later, sent, { ...source, date: '2027-05-04' })).toBeUndefined()
    },
)

test('a habit schedule skips rest days, stale snoozes and finished cycles', { tag: ['@logic', '@reminders'] }, () => {
    const now = new Date(2026, 11, 23, 12).getTime()
    const rule: ReminderRule = {
        id: 'scheduled',
        name: '',
        kind: 'habit',
        target: 'goal',
        zone: 'local',
        enabled: true,
        repeat: 'daily',
        time: '19:30',
        lead: 0,
        weekdays: [],
        date: '',
        start: now,
    }
    const source = {
        id: 'goal',
        name: '',
        kind: 'habit' as const,
        inactive: false,
        complete: async () => '',
        plan: { start: '2026-12-01', weekdays: [6], includes: (date: string) => date === '2026-12-26', open: () => {} },
    }
    const due = new Date(2026, 11, 26, 19, 30).getTime()
    expect(nextDelivery(rule, now, undefined, source)).toBe(due)
    expect(nextDelivery(rule, now, { at: now - 100, snooze: now + 100 }, source)).toBe(due)
    expect(nextDelivery(rule, due, { at: due }, source)).toBeUndefined()
    expect(nextDelivery(rule, due, undefined, { ...source, inactive: true })).toBeUndefined()
})

const reminderLogic = { tag: ['@logic', '@reminders'] }
const evening: ReminderRule = {
    id: 'habit:read',
    kind: 'habit',
    target: 'read',
    name: '',
    time: '23:59',
    date: '',
    repeat: 'daily',
    zone: 'local',
    start: 0,
    lead: 0,
    weekdays: [],
    enabled: true,
}

test(
    'waking across midnight preserves alarms and intentional snoozes but skips yesterday’s check-in',
    reminderLogic,
    () => {
        const yesterday = new Date(2026, 11, 31, 23, 59).getTime()
        const now = new Date(2027, 0, 1, 0, 1).getTime()
        const source = { kind: 'habit' as const, id: 'read', name: '读书', inactive: false, complete: async () => '' }
        const alarm = { ...evening, kind: 'alarm' as const, target: '' }
        expect(nextDelivery(alarm, now)).toBe(yesterday)
        expect(nextDelivery(evening, now, { at: yesterday, snooze: now }, source)).toBe(now)
        expect(nextDelivery(evening, now, undefined, source)).toBe(new Date(2027, 0, 1, 23, 59).getTime())
        expect(nextDelivery({ ...evening, time: '00:00' }, now, undefined, source)).toBe(now - 60_000)
    },
)

function reminderClient() {
    const scope = effectScope()
    const now = Date.now()
    const rule: ReminderRule = {
        ...evening,
        id: 'task:read',
        kind: 'task',
        time: clock(now),
        date: dateOf(now),
        repeat: 'once',
    }
    const data = shallowRef<ReminderData>({ rules: [rule] })
    const ready = ref(true)
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
        release = resolve
    })
    const sources = shallowRef<ReminderSource[]>([
        {
            kind: 'task',
            id: 'read',
            date: rule.date,
            name: '读书',
            inactive: false,
            complete: async () => '',
            move: async () => {
                await pending
                return ''
            },
        },
    ])
    let writes = 0
    const storage: ReminderStorage = {
        data,
        ready,
        error: ref(''),
        syncError: ref(''),
        conflict: ref(false),
        syncing: ref(false),
        lastSynced: ref(0),
        load: async () => {},
        sync: async () => {},
        async write(change) {
            writes++
            const before = data.value
            const after = change(before)
            await pending
            if (before !== data.value) throw new Error('old space')
            data.value = after
        },
    }
    const center = scope.run(() =>
        createReminders({
            storage,
            sources,
            navigate() {},
            activity() {},
            device: {
                now: ref(now),
                records: ref([]),
                error: ref(''),
                replace: async () => {},
                voiceEnabled: ref(false),
                setVoice: async () => true,
            },
        }),
    )!
    function switchSpace() {
        ready.value = false
        data.value = { rules: [{ ...rule }] }
        ready.value = true
    }
    return { center, sources, release, writes: () => writes, switchSpace, stop: () => scope.stop() }
}

test('an old check-in prompt cannot record the next day after midnight', reminderLogic, async () => {
    const { center, sources, stop } = reminderClient()
    try {
        center.storage.data.value = { rules: [evening] }
        let count = 0
        sources.value = [
            {
                ...sources.value[0],
                kind: 'habit',
                date: undefined,
                complete: async () => {
                    count++
                    return ''
                },
            },
        ]
        const item = center.entries.value[0]
        const yesterday = new Date()
        yesterday.setDate(yesterday.getDate() - 1)
        expect(await center.act({ ...item, at: yesterday.getTime() }, 'complete')).toBe(false)
        expect(count).toBe(0)
        expect(await center.act(item, 'complete')).toBe(true)
        expect(count).toBe(1)
    } finally {
        stop()
    }
})

test('a delayed task move cannot reset a matching reminder in the next space', reminderLogic, async () => {
    const client = reminderClient()
    try {
        const moving = client.center.act(client.center.entries.value[0], 'move')
        client.switchSpace()
        client.release()
        expect(await moving).toBe(false)
        expect(client.writes()).toBe(0)
        expect(client.center.issue.value).toBe('')
    } finally {
        client.stop()
    }
})

test(
    'a sleeping writer keeps only alarms still in the advance window after saving delivery',
    reminderLogic,
    async () => {
        const now = Date.now
        const before = new Date(2027, 4, 1, 12, 0).getTime()
        Date.now = () => before
        const client = reminderClient()
        try {
            const alarm: ReminderRule = {
                ...evening,
                kind: 'alarm',
                id: 'advance',
                target: '',
                name: '出发',
                lead: 10,
                time: '12:10',
            }
            client.center.storage.data.value = { rules: [...client.center.storage.data.value.rules, alarm] }
            const pending = client.center.tick()
            Date.now = () => before + 6 * 60_000
            client.release()
            await pending
            await client.center.tick()
            expect(client.writes()).toBe(1)
            expect(client.center.storage.data.value.sent).toHaveLength(2)
            expect(client.center.fired.value.map((item) => item.name)).toEqual(['出发'])
        } finally {
            Date.now = now
            client.stop()
        }
    },
)

test('a late delivery error stays in the old space and simultaneous wake events ring once', reminderLogic, async () => {
    const client = reminderClient()
    try {
        const old = client.center.tick()
        client.switchSpace()
        const wake = Promise.all([client.center.tick(), client.center.tick()])
        expect(client.writes()).toBe(2)
        client.release()
        await Promise.all([old, wake])
        await client.center.tick()
        expect(client.center.issue.value).toBe('')
        expect(client.writes()).toBe(2)
        expect(client.center.fired.value.map((item) => item.name)).toEqual(['读书'])
    } finally {
        client.stop()
    }
})

for (const reason of ['completed', 'disposed']) {
    test('a delivery in progress is suppressed when ' + reason, reminderLogic, async () => {
        const client = reminderClient()
        try {
            const pending = client.center.tick()
            if (reason === 'disposed') client.stop()
            else client.sources.value = [{ ...client.sources.value[0], inactive: true }]
            client.release()
            await pending
            expect(client.center.fired.value).toEqual([])
        } finally {
            client.stop()
        }
    })
}
