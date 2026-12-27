import { expect, test } from '@playwright/test'
import type { ReminderRule } from '../../app/src/contracts/reminders'
import { nextDelivery, validRule } from '../../app/src/features/reminders/schedule'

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
