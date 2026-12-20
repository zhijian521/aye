import { ref, shallowRef } from 'vue'

import type { PricePoint } from '../../../contracts/economy'
import type { EarningsEntry, EarningsStore, PointCardChange, QuickItem } from '../../../contracts/earnings'

export interface QuickDraft {
  kind: 'fixed' | 'variable' | 'custom'
  item?: { id: string; name: string; image?: string }
  preset?: QuickItem
  reference?: PricePoint
}
export interface SavedDraft {
  draft: QuickDraft
  name: string
  price: string
  quantity: string
  update: boolean
  roles: string[]
}
export type QuickWrite = { preset: QuickItem; entry?: EarningsEntry; expected?: number } | { preset?: undefined; entry: EarningsEntry }

function writeState<T>() {
  return { pending: shallowRef<T>(), busy: ref(false), error: ref('') }
}

function createLedgerWrites() {
  return {
    manual: writeState<EarningsEntry>(),
    correction: writeState<EarningsEntry>(),
    quick: writeState<QuickWrite>(),
    cards: writeState<PointCardChange>(),
    draft: shallowRef<SavedDraft>(),
    removing: ref(false),
    restoring: ref(false),
  }
}

// 导航卸载页面不会丢失原请求；不同账本适配器的重试状态彼此隔离。
const byStore = new WeakMap<EarningsStore, ReturnType<typeof createLedgerWrites>>()

export function useLedgerWrites(store?: EarningsStore) {
  if (!store) return createLedgerWrites()
  const known = byStore.get(store)
  if (known) return known
  const writes = createLedgerWrites()
  byStore.set(store, writes)
  return writes
}
