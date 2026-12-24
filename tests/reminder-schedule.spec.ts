import { expect, test } from '@playwright/test'
import type { ReminderRule } from '../src/contracts/reminders'
import { nextDelivery } from '../src/features/reminders/schedule'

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
