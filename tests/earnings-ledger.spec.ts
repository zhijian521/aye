import { expect, test } from '@playwright/test'

import { createEarningsEntry, summarizeEarningsMonth } from '../src/features/fantasy-assistant/earnings-ledger'
import type { EarningsEntry } from '../src/features/fantasy-assistant/earnings-ledger'

const draft = { id: 'entry-1', occurredOn: '2024-02-29', direction: 'income', amountCoinsText: '46000' }

function entry(overrides: Partial<typeof draft> = {}): EarningsEntry {
  const result = createEarningsEntry({ ...draft, ...overrides })
  if ('error' in result) throw new Error(result.error)
  return result.entry
}

test('new earnings entries store a real calendar day and an explicit integer coin amount', () => {
  expect(createEarningsEntry({ ...draft, note: '  手工记录  ', amountCoinsText: '  46000  ' })).toEqual({
    entry: { id: 'entry-1', occurredOn: '2024-02-29', direction: 'income', amountCoins: 46000, note: '手工记录' },
  })
  expect(entry({ occurredOn: '2000-02-29' }).note).toBe('')
  for (const occurredOn of ['0000-01-01', '2023-02-29', '1900-02-29', '2024-02-30', '2024-2-29', '2024-04-31', '2024-02-29\n']) {
    expect(createEarningsEntry({ ...draft, occurredOn })).toEqual({ error: 'invalid-day' })
  }
})

test('new earnings input does not guess currency, rounding or invalid directions', () => {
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

test('new earnings monthly summary excludes adjacent dates and preserves a negative net', () => {
  const entries = [
    entry({ id: 'jan', occurredOn: '2024-01-31' }),
    entry({ id: 'feb-start', occurredOn: '2024-02-01', amountCoinsText: '30' }),
    entry({ id: 'feb-end', occurredOn: '2024-02-29', direction: 'expense', amountCoinsText: '70' }),
    entry({ id: 'march', occurredOn: '2024-03-01' }),
  ]
  expect(summarizeEarningsMonth(entries, '2024-02')).toEqual({ count: 2, incomeCoins: 30n, expenseCoins: 70n, netCoins: -40n })
  expect(summarizeEarningsMonth(entries, '2024-04')).toEqual({ count: 0, incomeCoins: 0n, expenseCoins: 0n, netCoins: 0n })
  for (const month of ['2024-2', '2024-13', '0000-01', '2024-02\n']) {
    expect(() => summarizeEarningsMonth(entries, month)).toThrow(RangeError)
  }
})

test('monthly aggregation is exact even when the sum exceeds safe integer range', () => {
  const amountCoinsText = String(Number.MAX_SAFE_INTEGER)
  const first = entry({ id: 'large-1', amountCoinsText })
  const second = entry({ id: 'large-2', amountCoinsText })
  expect(first.amountCoins).toBe(Number.MAX_SAFE_INTEGER)
  expect(summarizeEarningsMonth([first, second], '2024-02').netCoins).toBe(18014398509481982n)
})
