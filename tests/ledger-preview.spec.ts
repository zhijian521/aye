import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { expect, test } from '@playwright/test'

import { previewLedger } from '../src/features/fantasy-assistant/ledger-preview'

const fixture = fileURLToPath(new URL('./fixtures/synthetic-ledger-v2.json', import.meta.url))
const backup = JSON.parse(await readFile(fixture, 'utf8'))

function summarize(data: unknown) {
  const result = previewLedger(JSON.stringify(data))
  if ('error' in result) throw new Error(result.error)
  return result.preview
}

test('v2 totals reconcile with the original app without combining the two books', () => {
  const preview = summarize(backup)
  expect(preview).toMatchObject({
    totalCount: 6, excludedCount: 0, firstDay: '2024-02-29', lastDay: '2024-03-02',
    income: { count: 2, income: 46000n, expense: 12500n },
    accounts: {
      cash: { count: 1, income: 46000n, expense: 0n },
      rmb: { count: 3, income: 4227n, expense: 4505n },
    },
  })
})

test('accepts v1 with omitted optional books and distinguishes invalid envelopes', () => {
  const v1 = { app: backup.app, format: 1, exportedAt: backup.exportedAt, characters: [], prices: [] }
  expect(summarize(v1)).toMatchObject({ format: 1, totalCount: 0, firstDay: '', lastDay: '' })
  expect(summarize({ ...v1, income: backup.income }).income.count).toBe(2)
  expect(previewLedger('{broken')).toEqual({ error: expect.stringContaining('无法解析') })
  expect(previewLedger(JSON.stringify({ ...v1, app: 'another-app' }))).toEqual({ error: expect.stringContaining('不是梦幻助手') })
  expect(previewLedger(JSON.stringify({ ...v1, format: 9 }))).toEqual({ error: expect.stringContaining('不支持此账本版本') })
  expect(previewLedger(JSON.stringify({ ...v1, income: null }))).toEqual({ error: expect.stringContaining('不是完整的账本备份') })
  const priceOnly = { app: backup.app, format: 2, exportedAt: backup.exportedAt, quickPrices: [] }
  expect(previewLedger(JSON.stringify(priceOnly))).toEqual({ error: expect.stringContaining('不是单价文件') })
})

test('excludes invalid and duplicate rows, caps diagnostics and sums large valid amounts exactly', () => {
  const row = backup.income[0]
  const input = { ...backup, income: [
    { ...row, id: 'duplicate' },
    { ...row, id: 'duplicate', amount: 1 },
    { ...row, date: '2023-02-29' },
    { ...row, id: 'bad-kind', kind: 'refund' },
    { ...row, id: 'negative', amount: -20 },
    { ...row, id: 'overflow', amount: Number.MAX_SAFE_INTEGER + 1 },
    { ...row, id: 'rounds-to-zero', amount: 0.1 },
    { ...row, id: 'large-1', amount: Number.MAX_SAFE_INTEGER },
    { ...row, id: 'large-2', amount: Number.MAX_SAFE_INTEGER },
    { ...row, id: 'rounded', amount: 1.6 },
  ], accounts: [
    { ...backup.accounts[1], currency: 'unknown' },
    { ...backup.accounts[1], id: row.id, amount: 1.239 },
    ...Array.from({ length: 8 }, () => null),
  ] }
  const preview = summarize(input)
  expect(preview).toMatchObject({
    totalCount: 20, excludedCount: 16,
    income: { count: 3, income: 18014398509481984n, expense: 0n },
    accounts: { rmb: { count: 1, income: 124n, expense: 0n } },
  })
  expect(preview.issues).toHaveLength(10)
  expect(preview.issues.slice(0, 8).map(({ reason }) => reason)).toEqual([
    '记录 ID 重复', '记录 ID 重复', '账目日期无效', '收支类型未知', '金额必须为正数',
    '金额超出可预览范围', '金额超出可预览范围', '币种未知',
  ])
})
