const LEGACY_APP = 'mh-toolbox-rs'
export const MAX_PREVIEW_MIB = 16
export const MAX_PREVIEW_BYTES = MAX_PREVIEW_MIB * 1024 * 1024
const ISSUE_LIMIT = 10

type Book = 'income' | 'accounts'
type Currency = 'cash' | 'rmb'

interface LedgerTotals {
  count: number
  income: bigint
  expense: bigint
}

interface LedgerIssue {
  book: Book
  row: number
  reason: string
}

interface LedgerPreview {
  format: 1 | 2
  totalCount: number
  excludedCount: number
  firstDay: string
  lastDay: string
  income: LedgerTotals
  accounts: Record<Currency, LedgerTotals>
  issues: LedgerIssue[]
}

export type LedgerPreviewResult = { preview: LedgerPreview } | { error: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function duplicateIds(rows: unknown[]) {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const row of rows) {
    if (!isRecord(row) || typeof row.id !== 'string') continue
    if (seen.has(row.id)) duplicates.add(row.id)
    seen.add(row.id)
  }
  return duplicates
}

function readRow(row: unknown, book: Book, duplicates: Set<string>) {
  if (!isRecord(row)) return '不是账目对象'
  const { id, date, kind, amount } = row
  if (typeof id !== 'string' || !id.trim()) return '缺少记录 ID'
  if (duplicates.has(id)) return '记录 ID 重复'
  if (!isDay(date)) return '账目日期无效'
  if (kind !== 'income' && kind !== 'expense') return '收支类型未知'
  // 收益流水固定使用梦幻币；账号账本才有独立的 currency 字段。
  const currency = book === 'income' ? 'cash' : row.currency
  if (currency !== 'cash' && currency !== 'rmb') return '币种未知'
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) return '金额必须为正数'
  const units = Math.round(currency === 'rmb' ? amount * 100 : amount)
  if (!Number.isSafeInteger(units) || units <= 0) return '金额超出可预览范围'
  return { date, kind, currency, amount: BigInt(units) } as const
}

function emptyTotals(): LedgerTotals {
  return { count: 0, income: 0n, expense: 0n }
}

export function previewLedger(text: string): LedgerPreviewResult {
  let input: unknown
  try {
    input = JSON.parse(text)
  } catch {
    return { error: 'JSON 损坏或无法解析，请重新从旧版导出账本。' }
  }

  if (!isRecord(input) || input.app !== LEGACY_APP) {
    return { error: '这不是梦幻助手 Rust/Tauri 版导出的账本。' }
  }
  const { format, exportedAt, characters, prices, income = [], accounts = [] } = input
  if (format !== 1 && format !== 2) {
    return { error: '不支持此账本版本，目前只支持格式 v1 和 v2。' }
  }
  if (!Number.isSafeInteger(exportedAt) || !Array.isArray(characters) || !Array.isArray(prices)
    || !Array.isArray(income) || !Array.isArray(accounts)) {
    return { error: '文件不是完整的账本备份，请选择「导出账本到文件」生成的 JSON，而不是单价文件。' }
  }

  const preview: LedgerPreview = {
    format, totalCount: income.length + accounts.length, excludedCount: 0, firstDay: '', lastDay: '',
    income: emptyTotals(), accounts: { cash: emptyTotals(), rmb: emptyTotals() }, issues: [],
  }
  const books = { income, accounts }
  for (const book of ['income', 'accounts'] as const) {
    const rows = books[book]
    const duplicates = duplicateIds(rows)
    rows.forEach((row, index) => {
      const record = readRow(row, book, duplicates)
      if (typeof record === 'string') {
        preview.excludedCount += 1
        if (preview.issues.length < ISSUE_LIMIT) preview.issues.push({ book, row: index + 1, reason: record })
        return
      }

      const totals = book === 'income' ? preview.income : preview.accounts[record.currency]
      totals.count += 1
      totals[record.kind] += record.amount
      if (!preview.firstDay || record.date < preview.firstDay) preview.firstDay = record.date
      if (record.date > preview.lastDay) preview.lastDay = record.date
    })
  }
  return { preview }
}
