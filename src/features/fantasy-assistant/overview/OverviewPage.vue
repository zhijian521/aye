<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'

import type { CharacterDraft, CharacterStore } from '../../../contracts/characters'
import type { AccountEntry, Currency, EconomyStore } from '../../../contracts/economy'
import type { GoalStore } from '../../../contracts/goals'
import type { EarningsEntry, EarningsStore, PointCardMonth } from '../../../contracts/earnings'
import { activeLocale, t } from '../../../localization'
import { CalendarIcon, ChevronRightIcon, NotebookIcon, RefreshIcon, TargetIcon, UserIcon, WalletIcon } from '../../../ui/icons'
import { clockLabel, ledgerCoins, summarizeOnlineDay } from '../earnings/ledger-report'
import { schoolEmblems } from '../game-asset-catalog'
import timeIcon from '../economy/icons/daily.svg'
import OverviewTrend from './OverviewTrend.vue'
import { Button, DataTable, DateTimeField, Dialog, Disclosure, EmptyState, IconButton, PageHeading, SegmentedControl, SurfacePanel, vTooltip } from '../../../ui'
import { isEarningsMonth, ledgerErrorMessage, numberFormat, today } from '../earnings/earnings-ledger'
import goldIcon from '../goals/icons/money.svg'
import marketIcon from '../economy/icons/bazaar.svg'
import stockIcon from '../economy/icons/goods.svg'
import { preference } from '../preferences'
import OverviewShortcuts from './OverviewShortcuts.vue'
import { readAccounts } from '../economy/automatic'
import { accountTotals, formatMoney } from '../economy/money'
import { goalProgress } from '../goals/progress'
import { buildOverview, buildRecentWeek, recentOverviewRanges } from './overview'

const props = defineProps<{ initialMonth?: string; store?: EarningsStore; economy?: EconomyStore; goals?: GoalStore; characters?: CharacterStore }>()
const emit = defineEmits<{ visit: [page: string, id?: string]; month: [month: string]; openAccounts: []; openGoals: []; openCharacters: [] }>()
const month = ref(props.initialMonth || today().slice(0, 7))
const automatic = preference('automatic')
const includeCharges = automatic && preference('bill')
const reviewing = ref(false)
const range = ref('today')
const day = ref(today())
const dateLabel = computed(() => new Intl.DateTimeFormat(activeLocale.value, {
  month: 'short', day: 'numeric', weekday: 'short',
}).format(new Date(day.value + 'T12:00:00')))
const todayTime = shallowRef<ReturnType<typeof summarizeOnlineDay>>()
const latest = computed(() => week.value?.days.at(-1))
const coin = (amount: bigint) => formatMoney(amount, 'coin')
const currencyName = (currency: Currency) => t(currency === 'coin' ? 'fantasy.market.coin' : 'fantasy.market.cny')
watch(month, value => { if (isEarningsMonth(value)) emit('month', value) })
const inventory = shallowRef<{ kinds: number; quantity: number }>()
const stockError = ref(false)
const recent = shallowRef<AccountEntry[]>([])
const daily = shallowRef<ReturnType<typeof accountTotals>>()
const online = shallowRef(new Set<string>())
let stockSequence = 0
async function refreshStock() {
  if (!props.economy) return
  const id = ++stockSequence
  stockError.value = false
  try {
    const rows = await props.economy.listStock()
    if (id === stockSequence) inventory.value = { kinds: rows.filter(r => r.quantity).length, quantity: rows.reduce((n, r) => n + r.quantity, 0) }
  } catch { if (id === stockSequence) stockError.value = true }
}
const loaded = shallowRef<ReturnType<typeof buildOverview>>()
const account = shallowRef<ReturnType<typeof accountTotals>>()
const dailyColumns = computed(() => [{ key: 'day', label: t('fantasy.desk.date') }, { key: 'income', label: t('fantasy.desk.incomeCoins'), numeric: true }, { key: 'expense', label: t('fantasy.desk.expenseCoins'), numeric: true }, { key: 'net', label: t('fantasy.desk.netCoins'), numeric: true }])
const accountColumns = computed(() => [{ key: 'currency', label: t('fantasy.desk.currency') }, { key: 'income', label: t('fantasy.desk.afterFee'), numeric: true }, { key: 'expense', label: t('fantasy.desk.expense'), numeric: true }, { key: 'net', label: t('fantasy.desk.net'), numeric: true }])
const dailyRows = computed(() => (loaded.value?.days ?? []).map(row => ({ id: row.day, cells: {
  day: t('fantasy.desk.day', { n: row.day }), income: numberFormat.format(row.income), expense: numberFormat.format(row.expense), net: numberFormat.format(row.net),
} })))
const accountRows = computed(() => {
  const totals = account.value
  if (!totals) return []
  return (['coin', 'cny'] as const).map(currency => {
    const { income, expense } = totals[currency]
    return { id: currency, cells: { currency: currencyName(currency), income: formatMoney(income, currency), expense: formatMoney(expense, currency), net: formatMoney(income - expense, currency) } }
  })
})
const growth = shallowRef<{ total: number; complete: number; characters: number; activeGoals: { id: string; name: string; percent: number }[] }>()
const roster = shallowRef<CharacterDraft[]>()
const rosterError = ref(false)
const characterNames = computed(() => new Map((roster.value ?? []).map(row => [row.id, row.name])))
const week = shallowRef<ReturnType<typeof buildRecentWeek>>()
const recentAccount = shallowRef<ReturnType<typeof accountTotals>>()
const balances = computed(() => {
  const totals = range.value === 'today' ? daily.value : recentAccount.value
  if (!totals) return []
  return (['coin', 'cny'] as const).map(currency => {
    const { income, expense } = totals[currency]
    const volume = income + expense
    return { currency, income, expense, volume, share: volume ? Number(income * 10000n / volume) / 100 : 0 }
  })
})
const recentWarning = ref('')
const recentAccountError = ref(false)
const rosterByServer = computed(() => {
  const groups = new Map<string, CharacterDraft[]>()
  for (const draft of roster.value ?? []) {
    const server = draft.server || t('fantasy.desk.noServer')
    const members = groups.get(server) ?? []
    members.push(draft)
    groups.set(server, members)
  }
  return groups
})
const accountError = ref(false)
const growthError = ref(false)
const loading = ref(false)
const warning = ref('')
let sequence = 0
const ledgerReads = new Map<string, Promise<[readonly EarningsEntry[], PointCardMonth]>>()
const accountReads = new Map<string, Promise<AccountEntry[]>>()

function readMonth<T>(pending: Map<string, Promise<T>>, key: string, read: () => Promise<T>) {
  const existing = pending.get(key)
  if (existing) return existing
  // 周、月统计共用同一次在途读取；完成后不缓存，重新读取能看到最新落账。
  const request = read().finally(() => pending.delete(key))
  pending.set(key, request)
  return request
}

const metrics = computed(() => {
  if (!loaded.value) return []
  const { totals, estimatedCoins } = loaded.value
  return [
    { label: t('fantasy.desk.gross'), value: totals.incomeCoins },
    { label: t('fantasy.desk.spent'), value: totals.expenseCoins },
    { label: t('fantasy.desk.earned'), value: totals.netCoins },
    { label: t('fantasy.desk.estimate'), value: estimatedCoins },
  ]
})

async function refresh(quiet = false) {
  const value = month.value
  const request = ++sequence
  if (!quiet) {
    loaded.value = account.value = undefined
    accountError.value = false
    warning.value = ''
    loading.value = false
  }
  const { store, economy } = props
  if (!store || !isEarningsMonth(value)) return
  loading.value = !quiet
  if (economy) void readMonth(accountReads, value, () => readAccounts(economy, value)).then((rows) => {
    if (request === sequence) {
      account.value = accountTotals(rows)
      accountError.value = false
    }
  }).catch(() => { if (request === sequence) accountError.value = true })
  try {
    const [entries, cards] = await readMonth(ledgerReads, value, () => Promise.all([store.listMonth(value), store.listPointCards(value)]))
    if (request === sequence) {
      loaded.value = buildOverview(entries, cards, value)
      warning.value = ''
    }
  } catch (error) {
    if (request === sequence) {
      loaded.value = undefined
      warning.value = ledgerErrorMessage(error) || t('fantasy.desk.monthError')
    }
  } finally {
    if (request === sequence) loading.value = false
  }
}

let recentSequence = 0
function refreshRecent() {
  const store = props.store
  if (!store) return
  const request = ++recentSequence
  day.value = today()
  const { dates, monthFrom, to } = recentOverviewRanges(day.value)
  const currentMonth = to.slice(0, 7)
  const weekMonths = [...new Set([dates[0].slice(0, 7), currentMonth])]
  void Promise.all(weekMonths.map((key) => readMonth(ledgerReads, key, () => Promise.all([store.listMonth(key), store.listPointCards(key)])))).then((rows) => {
    if (request !== recentSequence) return
    recentWarning.value = ''
    const cards = rows[rows.length - 1][1]
    todayTime.value = summarizeOnlineDay(cards.sessions, to, Date.now())
    const active = new Set(cards.sessions.filter(s => s.seconds === null).map(s => s.roleId))
    online.value = new Set([...(cards.roleLinks ?? []).filter(link => active.has(link.roleId)).map(link => link.characterId),
      ...(cards.profiles ?? []).filter(p => active.has(p.roleId)).map(p => p.id)])
    week.value = buildRecentWeek(rows.flatMap(([entries]) => entries), rows.map(([, cards]) => cards), dates)
  }).catch(() => { if (request === recentSequence) { week.value = undefined; recentWarning.value = t('fantasy.desk.weekError') } })
  const economy = props.economy
  if (economy) void Promise.all([monthFrom.slice(0, 7), currentMonth].map((key) => readMonth(accountReads, key, () => readAccounts(economy, key)))).then((rows) => {
    if (request !== recentSequence) return
    const entries = rows.flat().filter(({ day }) => day >= monthFrom && day <= to).sort((a, b) => b.day.localeCompare(a.day))
    recentAccountError.value = false
    recent.value = entries.slice(0, 4)
    daily.value = accountTotals(entries.filter(row => row.day === to))
    recentAccount.value = accountTotals(entries)
  }).catch(() => { if (request === recentSequence) { recentAccount.value = undefined; recentAccountError.value = true } })
}

let growthSequence = 0
async function refreshGrowth() {
  if (!props.characters) return
  const request = ++growthSequence
  rosterError.value = growthError.value = false
  // 队伍可独立展示，只有目标进度需要同时拿到档案和目标。
  const profilesRead = props.characters.list().then(profiles => {
    if (request === growthSequence) roster.value = profiles.map(({ draft }) => draft)
    return profiles
  }).catch(error => {
    if (request === growthSequence) rosterError.value = true
    throw error
  })
  try {
    const [profiles, records] = await Promise.all([profilesRead, props.goals?.list()])
    if (request !== growthSequence || !records) return
    const activeGoals = records.map(record => goalProgress(record, profiles)).filter(g => !g.completed)
      .map(({ record: { draft }, percent }) => ({ id: draft.id, name: draft.name, percent }))
    growth.value = { total: records.length, characters: profiles.length, complete: records.length - activeGoals.length, activeGoals }
  } catch {
    if (request === growthSequence) {
      growth.value = undefined
      growthError.value = true
    }
  }
}

function reload() {
  if (reviewing.value) void refresh()
  void refreshGrowth()
  refreshRecent()
  void refreshStock()
}

const monthScale = computed(() => {
  const values = loaded.value?.days.map(row => row.net) ?? []
  const high = values.reduce((a, b) => a > b ? a : b, 0n)
  const low = values.reduce((a, b) => a < b ? a : b, 0n)
  const scale = (value: bigint) => 100 * Number(value) / Number(high - low || 1n)
  const zero = scale(high)
  return {
    zero,
    bar: (net: bigint) => ({
      top: zero + '%', height: Math.abs(scale(net)) + '%', transform: net > 0n ? 'translateY(-100%)' : 'none',
    }),
  }
})

// 自动上线与结算可在其他页面发生。只在总览可见时更新，保留面板和展开的明细。
function updateTime() {
  if (document.hidden || loading.value || !props.store) return
  if (reviewing.value && month.value === today().slice(0, 7)) void refresh(true)
  refreshRecent()
}
const timer = window.setInterval(updateTime, 30000)
document.addEventListener('visibilitychange', updateTime)
onUnmounted(() => {
  window.clearInterval(timer)
  document.removeEventListener('visibilitychange', updateTime)
})

watch([month, reviewing], () => { if (reviewing.value) void refresh() })
void refreshGrowth()
refreshRecent()
void refreshStock()
</script>

<template>
  <div class="overview-page">
    <PageHeading :title="t('nav.overview')" :description="store ? dateLabel : undefined">
      <template v-if="store" #actions>
        <OverviewShortcuts @visit="id => emit('visit', id)" />
        <IconButton :icon="RefreshIcon" :label="t('fantasy.desk.refresh')" v-tooltip="t('fantasy.desk.refresh')" @click="reload" />
        <Button @click="reviewing = true" aria-haspopup="dialog">
          <template #icon><CalendarIcon class="zj-icon" /></template>{{ t('fantasy.panorama.review') }}
        </Button>
      </template>
    </PageHeading>
    <SurfacePanel v-if="!store" class="fantasy-panel">
      <EmptyState :title="t('fantasy.desk.desktop')" :description="t('fantasy.desk.desktopHint')" />
    </SurfacePanel>
    <template v-else>
      <SurfacePanel class="panorama fantasy-panel">
        <div class="stat">
          <img :src="goldIcon" alt="" />
          <span>{{ t('fantasy.panorama.net') }}</span>
          <strong v-tooltip="latest ? coin(latest.net) : undefined">{{ latest ? ledgerCoins(latest.net) : '—' }}</strong>
          <small>{{ latest ? t('fantasy.panorama.dailyCount', { n: latest.count }) : '—' }}</small>
        </div>
        <div class="stat">
          <img :src="timeIcon" alt="" />
          <span>{{ t('fantasy.panorama.todayTime') }}</span>
          <strong>{{ week && todayTime ? clockLabel(todayTime.seconds) : '—' }}</strong>
          <small>{{ week && todayTime ? t('fantasy.desk.estimate') + ' ' + ledgerCoins(todayTime.cost) : '—' }}</small>
        </div>
        <div class="stat">
          <img :src="stockIcon" alt="" />
          <span>{{ t('fantasy.desk.stock') }}</span>
          <Button v-if="stockError" size="sm" @click="refreshStock">{{ t('common.retry') }}</Button>
          <template v-else>
            <strong>{{ inventory ? t('fantasy.panorama.items', { n: numberFormat.format(inventory.quantity) }) : '—' }}</strong>
            <small>{{ inventory ? t('fantasy.panorama.types', { n: inventory.kinds }) : '—' }}</small>
          </template>
        </div>
      </SurfacePanel>
      <div class="dashboard">
        <SurfacePanel as="section" class="fantasy-panel trend-panel" :aria-label="t('fantasy.desk.trend')">
          <p v-if="recentWarning" role="alert">{{ recentWarning }}</p>
          <OverviewTrend v-else-if="week" :week="week" />
          <p v-else role="status">{{ t('fantasy.desk.loading') }}</p>
        </SurfacePanel>
        <SurfacePanel v-if="economy" as="section" class="fantasy-panel accounts" :aria-label="t('nav.accounts')">
          <header>
            <h2><WalletIcon class="zj-icon" />{{ t('fantasy.panorama.account') }}</h2>
            <SegmentedControl v-model="range" :label="t('fantasy.panorama.period')" :options="[
              { value: 'today', label: t('fantasy.panorama.today') }, { value: 'month', label: t('fantasy.desk.month') }]" />
            <IconButton :icon="ChevronRightIcon" size="sm" :label="t('fantasy.desk.openBook')" @click="emit('openAccounts')" />
          </header>
          <p v-if="recentAccountError" role="alert">{{ t('fantasy.desk.recentError') }}</p>
          <p v-else-if="!balances.length" role="status">{{ t('fantasy.desk.loading') }}</p>
          <template v-else>
            <div v-for="{ currency, income, expense, volume, share } in balances" :key="currency" class="balance">
              <div class="currency">
                <img :src="currency === 'coin' ? goldIcon : marketIcon" alt="" />
                <span>{{ currencyName(currency) }}</span><small>{{ t('fantasy.desk.net') }}</small>
                <strong :class="{ loss: expense > income }">{{ formatMoney(income - expense, currency) }}</strong>
              </div>
              <div class="ratio" :class="{ filled: volume > 0n }" aria-hidden="true"><i :style="{ width: share + '%' }"></i></div>
              <div class="amounts">
                <span>{{ t('fantasy.desk.income') }} {{ formatMoney(income, currency) }}</span>
                <span>{{ t('fantasy.desk.expense') }} {{ formatMoney(expense, currency) }}</span>
              </div>
            </div>
            <small v-if="!automatic">{{ t('fantasy.panorama.autoOff') }}</small>
          </template>
        </SurfacePanel>
        <SurfacePanel v-if="characters" as="section" class="fantasy-panel" aria-labelledby="overview-team-title">
          <header>
            <h2 id="overview-team-title"><UserIcon class="zj-icon" />{{ t('fantasy.desk.team') }}</h2>
            <small v-if="roster && !rosterError">{{ t('fantasy.panorama.team', { n: roster.length }) }}</small>
            <small v-if="week && online.size" class="online">{{ t('fantasy.panorama.live', { n: online.size }) }}</small>
            <IconButton :icon="ChevronRightIcon" size="sm" :label="t('fantasy.desk.openRoster')" @click="emit('openCharacters')" />
          </header>
          <p v-if="rosterError">{{ t('fantasy.desk.teamError') }}</p>
          <p v-else-if="!roster" role="status">{{ t('fantasy.desk.loadingTeam') }}</p>
          <Button v-else-if="!rosterByServer.size" class="empty" variant="ghost" @click="emit('openCharacters')">{{ t('fantasy.desk.openRoster') }} →</Button>
          <div v-else class="members" :aria-label="t('fantasy.desk.servers')">
            <template v-for="[server, members] in rosterByServer" :key="server">
              <button v-for="member in members" :key="member.id" class="member" @click="emit('visit', 'characters', member.id)">
                <span class="avatar" aria-hidden="true">
                  <img v-if="schoolEmblems.has(member.school?.trim())" :src="schoolEmblems.get(member.school.trim())" alt="" />
                  <template v-else>{{ Array.from(member.name)[0] }}</template>
                </span>
                <span>{{ member.name }} <small v-if="week && online.has(member.id)" class="online">{{ t('fantasy.desk.online') }}</small></span>
                <small>{{ [server, member.school, member.level == null ? '' : t('fantasy.desk.level', { n: member.level })].filter(Boolean).join(' · ') }}</small>
              </button>
            </template>
          </div>
        </SurfacePanel>
        <SurfacePanel v-if="goals && characters" as="section" class="fantasy-panel" :aria-label="t('fantasy.desk.progress')">
          <header class="goal-heading">
            <h2><TargetIcon class="zj-icon" />{{ t('nav.goals') }}</h2>
            <small v-if="growth">{{ t('fantasy.desk.completed', { n: growth.characters, complete: growth.complete, total: growth.total }) }}</small>
            <IconButton :icon="ChevronRightIcon" size="sm" :label="t('fantasy.desk.openGoals')" @click="emit('openGoals')" />
          </header>
          <p v-if="growthError" role="alert">{{ t('fantasy.desk.growthError') }}</p>
          <template v-else-if="growth">
            <div v-if="growth.activeGoals.length" class="targets">
              <button v-for="goal in growth.activeGoals" :key="goal.id" @click="emit('visit', 'goals', goal.id)" :aria-label="goal.name" :aria-description="goal.percent + '%'">
                <span>{{ goal.name }}</span><span>{{ goal.percent }}%</span>
                <i><b :style="{ width: goal.percent + '%' }"></b></i>
              </button>
            </div>
            <Button v-else class="empty" variant="ghost" @click="emit('openGoals')">{{ t('fantasy.desk.noGoals') }} →</Button>
          </template>
          <p v-else role="status">{{ t('fantasy.desk.loadingGoals') }}</p>
        </SurfacePanel>
      </div>
      <SurfacePanel v-if="recent.length && !recentAccountError" as="section" class="recent fantasy-panel">
        <header><h2><NotebookIcon class="zj-icon" />{{ t('fantasy.desk.recent') }}</h2>
          <Button size="sm" variant="ghost" @click="emit('openAccounts')">{{ t('fantasy.panorama.viewAll') }} →</Button>
        </header>
        <div class="transactions">
          <div v-for="entry in recent" :key="entry.id">
            <small>{{ entry.day.slice(5).replace('-', '/') }}</small>
            <span class="name" v-tooltip="entry.name">{{ entry.name }}
              <small v-if="entry.characterId && !rosterError">{{ characterNames.get(entry.characterId) }}</small>
            </span>
            <span :class="entry.direction === 'income' ? 'online' : 'loss'">{{ entry.direction === 'income' ? '+' : '−' }}{{ formatMoney(entry.amount - entry.fee, entry.currency) }}</span>
          </div>
        </div>
      </SurfacePanel>
      <Dialog v-model:open="reviewing" size="lg" class="review" :title="t('fantasy.panorama.review')" :close-label="t('common.closeDialog')">
        <div class="overview-controls">
          <DateTimeField :label="t('fantasy.desk.picker')" v-model="month" type="month" />
          <IconButton :icon="RefreshIcon" :loading="loading" :label="t('fantasy.desk.refresh')" @click="reload" />
        </div>
        <p v-if="warning" role="alert">{{ warning }}</p>
        <p v-else-if="loading" role="status">{{ t('fantasy.desk.loadingData') }}</p>
        <p v-else-if="!isEarningsMonth(month)">{{ t('fantasy.desk.invalid') }}</p>
        <template v-if="loaded">
          <section class="month-metrics" :aria-label="t('fantasy.desk.summary')">
            <SurfacePanel v-for="metric in metrics" :key="metric.label" class="month-metric fantasy-panel" variant="quiet">
              <p>{{ metric.label }}</p><p>{{ coin(metric.value) }}</p>
            </SurfacePanel>
          </section>
          <SurfacePanel as="section" class="month-section fantasy-panel" variant="quiet" :aria-label="t('fantasy.desk.dailyChart')">
            <h2>{{ t('fantasy.desk.daily') }}</h2>
            <p v-if="!loaded.totals.count">{{ t('fantasy.desk.noData') }}</p>
            <template v-else>
              <p>{{ t('fantasy.desk.axis', { n: loaded.totals.count }) }}</p>
              <div class="review-chart">
                <div class="baseline" :style="{ top: monthScale.zero + '%' }"></div>
                <div v-for="row in loaded.days" :key="row.day" class="bar" v-tooltip="t('fantasy.desk.day', { n: row.day }) + ' · ' + coin(row.net)">
                  <i v-if="row.net" :class="{ loss: row.net < 0n }" :style="monthScale.bar(row.net)"></i>
                  <small v-if="row.day === 1 || row.day % 5 === 0">{{ row.day }}</small>
                </div>
              </div>
              <Disclosure :summary="t('fantasy.desk.dailyLink')">
                <DataTable :label="t('fantasy.desk.table')" :columns="dailyColumns" :rows="dailyRows" />
              </Disclosure>
            </template>
          </SurfacePanel>
          <SurfacePanel as="section" variant="quiet" class="month-section fantasy-panel" :aria-label="t('fantasy.desk.timePolicy')">
            <h2>{{ t('fantasy.desk.policy') }}</h2>
            <p>{{ t('fantasy.desk.sessions', { complete: loaded.completeSessions, active: loaded.active }) }}
              {{ t(includeCharges ? 'fantasy.desk.counted' : 'fantasy.desk.notCounted') }}</p>
          </SurfacePanel>
        </template>
        <SurfacePanel v-if="economy && isEarningsMonth(month)" as="section" class="month-section fantasy-panel" variant="quiet" :aria-label="t('nav.accounts')">
          <div class="overview-controls"><h2>{{ t('nav.accounts') }}</h2><Button @click="reviewing = false; emit('openAccounts')">{{ t('fantasy.desk.openBook') }}</Button></div>
          <p v-if="accountError" role="alert">{{ t('fantasy.desk.accountError') }}</p>
          <p v-else-if="!account" role="status">{{ t('fantasy.desk.loadingBook') }}</p>
          <DataTable v-else :label="t('fantasy.desk.rows')" :columns="accountColumns" :rows="accountRows" />
        </SurfacePanel>
      </Dialog>
    </template>
  </div>
</template>

<style scoped>
.overview-page {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  container: overview / inline-size;
  --gain: var(--zj-status-success-ink);
  --loss: var(--zj-status-danger-ink);
  --zj-panel-padding: 13px 16px;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.overview-page :deep(.heading-copy) { flex-basis: auto; }
.overview-page :deep(.heading-actions) { align-items: center; }
.panorama {
  display: grid;
  grid-template-columns: 1.12fr 1fr 1fr;
  align-items: center;
  --zj-panel-padding: clamp(16px, 2.3cqi, 32px) 30% clamp(16px, 2.3cqi, 32px) 2.6cqi;
  isolation: isolate;
  overflow: hidden;
}
.panorama::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  background: url('../earnings/waterfront.svg') no-repeat right center / 100% 100%;
  mask-image: linear-gradient(95deg, #0003, #0002 52%, #0004 65%, black 79%);
}
.stat { position: relative; display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 3px 1.2cqi; font-size: var(--zj-text-control); }
.stat + .stat { padding-inline-start: 2cqi; border-inline-start: 1px solid var(--zj-border); }
.stat img { aspect-ratio: 1; object-fit: contain; grid-row: span 3; align-self: center; width: clamp(32px, 4cqi, 48px); }
.stat strong { font-size: clamp(20px, 2.5cqi, 32px); line-height: 1.25; }
strong, h2 { font-weight: 400; }
small, .amounts { font-size: var(--zj-text-caption); color: var(--zj-muted); }
h2, p { margin: 0; }
.dashboard { display: grid; gap: 12px; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); }
.dashboard header, .recent header, h2, .currency, .amounts, .overview-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
}
h2 { font-size: var(--zj-text-section); }
.dashboard header > :last-child, .recent header > :last-child, .currency strong { margin-inline-start: auto; }
.accounts { display: grid; grid-template-rows: auto 1fr 1fr; align-items: center; gap: 10px; }
.accounts header, .goal-heading { flex-wrap: nowrap; }
.accounts header :deep(.segment-face) { padding-inline: 8px; }
.goal-heading h2 { flex: none; }
.goal-heading small { line-height: 1.25; }
.name small { margin-left: 5px; }
.accounts header h2 { margin-inline-end: auto; }
.accounts header > :last-child { margin-inline-start: 0; }
.currency img { width: 24px; height: 24px; object-fit: contain; }
.currency strong { font-size: clamp(16px, 1.9cqi, 21px); }
.ratio, .ratio i, .targets i, .targets b { display: block; background: var(--zj-control-track); border-radius: 6px; height: 6px; }
.ratio { margin: 8px 0 6px; }
.ratio.filled { background: color-mix(in srgb, var(--loss) 68%, transparent); }
.ratio i, .targets b { background: color-mix(in srgb, var(--gain) 84%, transparent); }
.amounts { justify-content: space-between; }
.amounts span::before { content: ''; display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: var(--gain); margin: 0 5px 2px 0; }
.amounts span + span::before { background: var(--loss); }
.members, .targets, .transactions { display: grid; gap: 4px; margin-top: 8px; }
.members, .targets { max-height: 180px; overflow: auto; scrollbar-width: thin; }
.members { grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr)); }
.member, .targets button {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 3px 10px;
  padding: 8px;
  border: 0;
  background: none;
  border-radius: var(--zj-radius);
  text-align: start;
  font: inherit;
  color: inherit;
  cursor: pointer;
}
.member { background: var(--zj-control-track); }
.member:hover, .targets button:hover { background: var(--zj-row-hover); }
.member:focus-visible, .targets button:focus-visible { outline-offset: -2px; }
.avatar { grid-row: span 2; display: grid; place-items: center; width: 36px; height: 36px; background: var(--zj-accent); border-radius: 50%; font-size: 17px; }
.avatar img { width: 100%; height: 100%; object-fit: contain; }
.online { color: var(--gain); }
.loss { color: var(--loss); }
.targets button { grid-template-columns: 1fr auto; padding: 6px 4px; gap: 8px; }
.targets i { grid-column: 1 / -1; }
.targets b { background: var(--zj-status-warning-ink); }
.empty { margin: 12px auto 4px; display: flex; }
.transactions { grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 28px; }
.transactions > div { display: flex; align-items: baseline; gap: 10px; padding: 6px 0; border-top: 1px solid var(--zj-border); }
.transactions small { flex: none; }
.name { flex: 1; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.month-metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.month-metric p + p { font-size: 18px; margin-top: 5px; }
.month-section, .month-metric { margin-top: 12px; }
.month-section { display: grid; gap: 8px; }
.overview-controls { align-items: end; justify-content: space-between; }
@container overview (max-width: 810px) {
  .panorama { padding-inline-end: 23%; }
  .panorama::before { mask-image: linear-gradient(95deg, #0002 65%, black 90%); }
  .dashboard { grid-template-columns: minmax(0, 1.18fr) minmax(0, 1fr); }
  .dashboard > section { padding: 11px; }
}
@container overview (max-width: 705px) {
  .dashboard, .transactions { grid-template-columns: minmax(0, 1fr); }
  .panorama { padding-inline-end: 3%; }
  .panorama::before { opacity: .28; }
  .stat img { display: none; }
  .stat { grid-template-columns: minmax(0, 1fr); }
  .month-metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-height: 700px) {
  .overview-page { gap: 9px; --zj-panel-padding: 9px 13px; }
  .dashboard { gap: 9px; }
  .panorama { padding-block: 12px; }
  .stat { row-gap: 1px; }
  .member { padding: 4px 6px; row-gap: 0; }
  .members, .targets { max-height: 143px; gap: 3px; margin-top: 4px; }
  .targets button { padding-block: 4px; gap: 6px; }
  .avatar { width: 31px; height: 31px; }
  .dashboard header { min-height: 28px; }
}
@media (forced-colors: active) { .panorama::before { display: none; } }
.review-chart { display: flex; position: relative; height: clamp(70px, 14vh, 165px); margin: 4px 0 22px; }
.baseline { position: absolute; width: 100%; border-top: 1px solid var(--zj-border); }
.bar { flex: 1; position: relative; }
.bar:hover { background: var(--zj-control-track); }
.bar i { position: absolute; inset-inline: 20%; background: var(--gain); min-height: 1px; border-radius: 3px; }
.bar i.loss { background: var(--loss); }
.bar small { position: absolute; top: calc(100% + 3px); width: 100%; text-align: center; }
</style>
