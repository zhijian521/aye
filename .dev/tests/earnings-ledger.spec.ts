import { expect, test } from '@playwright/test'

import {
    coinUnits,
    estimateCardCost,
    parseCoinUnits,
    createEarningsEntry,
    summarizeEarningsMonth,
} from '../../app/src/features/fantasy-assistant/earnings/earnings-ledger'
import {
    harvestRows,
    harvestSeries,
    ledgerCoins,
    rankHarvest,
    receiptGroups,
    recordedTime,
    reportSeries,
    summarizeOnlineDay,
} from '../../app/src/features/fantasy-assistant/earnings/ledger-report'
import type { EarningsEntry, PointCardSession } from '../../app/src/contracts/earnings'

test('ledger inputs in ten-thousands round-trip exactly down to one coin', { tag: '@logic' }, () => {
    for (const n of [1, 7, 100, 9999, 10_000, 10_001, 15_000, 812_345, 1_000_000_000, Number.MAX_SAFE_INTEGER]) {
        expect(parseCoinUnits(coinUnits(n))).toBe(n)
    }
    expect(coinUnits(810000)).toBe('81')
    expect(parseCoinUnits('0.5')).toBe(5000)
    expect(parseCoinUnits(' 81.2345 ')).toBe(812345)
    expect(parseCoinUnits('0.0001')).toBe(1)
    for (const invalid of ['', '.', '0', '-1', '1.00001', '1e2', '1万', '1,200', '900719925474.0992']) {
        expect(parseCoinUnits(invalid)).toBeUndefined()
    }
})

test('点卡预估和跨日拆分按累计整秒算，半币进位只计算一次', { tag: '@logic' }, () => {
    const midnight = new Date('2026-12-01T00:00:00').getTime()
    const session: PointCardSession = {
        id: 's',
        roleId: 'r',
        occurredOn: '2026-11-30',
        startedAt: midnight - 1000,
        seconds: 2,
        unitCoins: 300,
        costCoins: 1,
    }
    expect(estimateCardCost(1, 299)).toBe(0)
    expect(estimateCardCost(1, 300)).toBe(1)
    expect(estimateCardCost(2, 300)).toBe(1)
    expect(summarizeOnlineDay([session], '2026-11-30', midnight + 1000).cost).toBe(1n)
    expect(summarizeOnlineDay([session], '2026-12-01', midnight + 1000).cost).toBe(0n)
})

const draft = { id: 'entry-1', occurredOn: '2024-02-29', direction: 'income', amountCoinsText: '46000' }

function entry(overrides: Partial<typeof draft> = {}): EarningsEntry {
    const result = createEarningsEntry({ ...draft, ...overrides })
    if ('error' in result) throw new Error(result.error)
    return result.entry
}

test('new earnings entries store a real calendar day and an explicit integer coin amount', { tag: '@logic' }, () => {
    expect(createEarningsEntry({ ...draft, note: '  手工记录  ', amountCoinsText: '  46000  ' })).toEqual({
        entry: { id: 'entry-1', occurredOn: '2024-02-29', direction: 'income', amountCoins: 46000, note: '手工记录' },
    })
    expect(entry({ occurredOn: '2000-02-29' }).note).toBe('')
    for (const occurredOn of [
        '0000-01-01',
        '2023-02-29',
        '1900-02-29',
        '2024-02-30',
        '2024-2-29',
        '2024-04-31',
        '2024-02-29\n',
    ]) {
        expect(createEarningsEntry({ ...draft, occurredOn })).toEqual({ error: 'invalid-day' })
    }
})

test('new earnings input does not guess currency, rounding or invalid directions', { tag: '@logic' }, () => {
    for (const amountCoinsText of ['', '0', '-1', '+1', '1.5', '1e4', '1,000', '1 万', '１２３', '9007199254740992']) {
        expect(createEarningsEntry({ ...draft, amountCoinsText })).toEqual({ error: 'invalid-amount' })
    }
    expect(createEarningsEntry({ ...draft, direction: 'refund' })).toEqual({ error: 'invalid-direction' })
    expect(createEarningsEntry({ ...draft, id: '' })).toEqual({ error: 'invalid-id' })
    expect(createEarningsEntry({ ...draft, id: ' entry-1' })).toEqual({ error: 'invalid-id' })
    expect(createEarningsEntry({ ...draft, id: 'mock-id\n' })).toEqual({ error: 'invalid-id' })
    expect(createEarningsEntry({ ...draft, note: '😀'.repeat(500) })).toHaveProperty('entry')
    expect(createEarningsEntry({ ...draft, note: '😀'.repeat(501) })).toEqual({ error: 'invalid-note' })
})

test('new earnings monthly summary excludes adjacent dates and preserves a negative net', { tag: '@logic' }, () => {
    const entries = [
        entry({ id: 'jan', occurredOn: '2024-01-31' }),
        entry({ id: 'feb-start', occurredOn: '2024-02-01', amountCoinsText: '30' }),
        entry({ id: 'feb-end', occurredOn: '2024-02-29', direction: 'expense', amountCoinsText: '70' }),
        entry({ id: 'march', occurredOn: '2024-03-01' }),
    ]
    expect(summarizeEarningsMonth(entries, '2024-02')).toEqual({
        count: 2,
        incomeCoins: 30n,
        expenseCoins: 70n,
        netCoins: -40n,
    })
    expect(summarizeEarningsMonth(entries, '2024-04')).toEqual({
        count: 0,
        incomeCoins: 0n,
        expenseCoins: 0n,
        netCoins: 0n,
    })
    for (const month of ['2024-2', '2024-13', '0000-01', '2024-02\n']) {
        expect(() => summarizeEarningsMonth(entries, month)).toThrow(RangeError)
    }
})

test('monthly aggregation is exact even when the sum exceeds safe integer range', { tag: '@logic' }, () => {
    const amountCoinsText = String(Number.MAX_SAFE_INTEGER)
    const first = entry({ id: 'large-1', amountCoinsText })
    const second = entry({ id: 'large-2', amountCoinsText })
    expect(first.amountCoins).toBe(Number.MAX_SAFE_INTEGER)
    expect(summarizeEarningsMonth([first, second], '2024-02').netCoins).toBe(18014398509481982n)
})

test(
    'report counts income and unique physical items, allocates the coin remainder once and keeps prices separate',
    { tag: '@logic' },
    () => {
        const quick = { name: '金刚石', quantity: 1, unitCoins: 100, splitRoleIds: ['a', 'b', 'c'] }
        const first = { ...entry({ amountCoinsText: '100' }), quick }
        const rows = [
            first,
            { ...first, id: 'second' },
            { ...first, id: 'third', quick: { ...quick, unitCoins: 110 }, amountCoins: 110 },
            { ...first, id: 'coins', quick: { name: '金币', quantity: 1, unitCoins: 100 } },
            entry({ direction: 'expense' }),
            entry({ id: 'manual', amountCoinsText: '6' }),
        ]
        const all = harvestRows(rows, '')
        expect(all).toHaveLength(5)
        expect(rankHarvest(all, 'amount')).toEqual([{ name: '金刚石', quantity: 3n, amount: 310n }])
        expect(receiptGroups(all).map((r) => r.amount)).toEqual([200n, 110n, 100n, 6n])
        const cards = receiptGroups(
            harvestRows(
                rows.map((row) => (row.id === 'manual' ? { ...row, note: '金刚石' } : row)),
                '',
            ),
            'item',
        )
        expect(cards.map((card) => [card.name, card.quantity, card.amount, card.parts.length])).toEqual([
            ['金刚石', 3n, 310n, 3],
            ['金币', 0n, 100n, 1],
            ['金刚石', 0n, 6n, 1],
        ])
        expect(['a', 'b', 'c'].map((id) => harvestRows([first], id)[0].amount)).toEqual([34n, 33n, 33n])
        expect(harvestRows(rows, ':unassigned')).toHaveLength(2)
        expect(recordedTime(first)).toBe('')
        expect(recordedTime({ ...first, recordedAt: new Date(2024, 1, 29, 3, 5).getTime() })).toBe('03:05')
    },
)

test(
    'report splits at local midnight, keeps the original rounding and stops billing at the last confirmed detection',
    { tag: '@logic' },
    () => {
        const midnight = new Date(2025, 1, 1).getTime()
        const session: PointCardSession = {
            id: 's',
            occurredOn: '2025-01-31',
            roleId: 'one',
            unitCoins: 1,
            startedAt: midnight - 300000,
            seconds: 600,
            costCoins: 1,
        }
        const days = ['2025-01-31', '2025-02-01']
        const income = harvestSeries(days, harvestRows([entry({ occurredOn: days[0], amountCoinsText: '11' })], ''))
        const series = reportSeries(income, [session], midnight + 600000)
        expect(series.map((d) => d.amount)).toEqual([11n, 0n])
        expect(series.map((d) => d.seconds)).toEqual([300, 300])
        expect(series.map((d) => d.cost)).toEqual([1n, 0n])
        const active = {
            ...session,
            seconds: null,
            costCoins: null,
            automatic: true,
            lastSeen: midnight + 60000,
            unitCoins: 15000,
        }
        const paused = { ...session, id: 'pause', startedAt: null, unbilled: true, costCoins: 0 }
        const refreshed = reportSeries(income, [active], midnight + 600000)
        expect(refreshed.map((d) => d.seconds)).toEqual([300, 60])
        expect(refreshed.map((d) => d.amount)).toEqual([11n, 0n])
        expect(series.map((d) => d.seconds)).toEqual([300, 300])
        expect(summarizeOnlineDay([active, paused], days[0], midnight + 600000)).toEqual({ seconds: 900, cost: 7500n })
        expect(summarizeOnlineDay([active, paused], days[1], midnight + 600000)).toEqual({ seconds: 60, cost: 1500n })
    },
)

test(
    'the ledger uses compact hundreds of millions only for display and keeps signed coin precision',
    { tag: '@logic' },
    () => {
        expect(ledgerCoins(9_999)).toBe('9,999 币')
        expect(ledgerCoins(99_999_999n)).toBe('9,999.9999 万')
        expect(ledgerCoins(100_000_000)).toBe('1 亿')
        expect(ledgerCoins(166_600_000n)).toBe('1.67 亿')
        expect(ledgerCoins(-120_000_000n)).toBe('−1.2 亿')
        expect(ledgerCoins(12_345_678_901_234_567n)).toBe('123,456,789.01 亿')
    },
)
