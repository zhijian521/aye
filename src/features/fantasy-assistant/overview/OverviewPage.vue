<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef } from 'vue'

import type { CharacterDraft, CharacterStore } from '../../../contracts/characters'
import type { AccountEntry, Currency, EconomyStore } from '../../../contracts/economy'
import type { GoalStore } from '../../../contracts/goals'
import type { EarningsStore } from '../../../contracts/earnings'
import { activeLocale, t } from '../../../localization'
import { ChevronRightIcon, NotebookIcon, TargetIcon, UserIcon, WalletIcon } from '../../../ui/icons'
import { clockLabel, ledgerCoins, summarizeOnlineDay } from '../earnings/ledger-report'
import { schoolEmblems } from '../game-asset-catalog'
import timeIcon from '../economy/icons/daily.svg'
import OverviewTrend from './OverviewTrend.vue'
import { Button, EmptyState, IconButton, PageHeading, SegmentedControl, SurfacePanel, vTooltip } from '../../../ui'
import { numberFormat, today } from '../earnings/earnings-ledger'
import goldIcon from '../goals/icons/money.svg'
import yuanIcon from '../economy/icons/yuan.svg'
import stockIcon from '../economy/icons/goods.svg'
import { preference } from '../preferences'
import FantasySummary from '../FantasySummary.vue'
import RecentTransactions from './RecentTransactions.vue'
import { readAccounts } from '../economy/automatic'
import { accountTotals, formatMoney } from '../economy/money'
import { goalProgress } from '../goals/progress'
import { buildRecentWeek, recentOverviewRanges } from './overview'

const props = defineProps<{ store?: EarningsStore; economy?: EconomyStore; goals?: GoalStore; characters?: CharacterStore }>()
const emit = defineEmits<{ visit: [page: string, id?: string]; openAccounts: []; openGoals: []; openCharacters: [] }>()
const automatic = preference('automatic')
const range = ref('today')
const day = ref(today())
const dateLabel = computed(() => new Intl.DateTimeFormat(activeLocale.value, {
  month: 'short', day: 'numeric', weekday: 'short',
}).format(new Date(day.value + 'T12:00:00')))
const todayTime = shallowRef<ReturnType<typeof summarizeOnlineDay>>()
const latest = computed(() => week.value?.days.at(-1))
const coin = (amount: bigint) => formatMoney(amount, 'coin')
const currencyName = (currency: Currency) => t(currency === 'coin' ? 'fantasy.market.coin' : 'fantasy.market.cny')
const inventory = shallowRef<{ kinds: number; quantity: number }>()
const stockError = ref(false)
const recent = shallowRef<AccountEntry[]>([])
const daily = shallowRef<ReturnType<typeof accountTotals>>()
const online = shallowRef(new Set<string>())
let stockSequence = 0
async function refreshStock() {
  if (!props.economy) return
  const id = ++stockSequence
  try {
    const rows = await props.economy.listStock()
    if (id !== stockSequence) return
    stockError.value = false
    inventory.value = { kinds: rows.filter(r => r.quantity).length, quantity: rows.reduce((n, r) => n + r.quantity, 0) }
  } catch { if (id === stockSequence) stockError.value = true }
}
const growth = shallowRef<{ total: number; complete: number; characters: number; activeGoals: { id: string; name: string; percent: number }[] }>()
const roster = shallowRef<CharacterDraft[]>()
const rosterError = ref(false)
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
const growthError = ref(false)

let recentSequence = 0
function refreshRecent() {
  const store = props.store
  if (!store) return
  const request = ++recentSequence
  day.value = today()
  const { dates, monthFrom, to } = recentOverviewRanges(day.value)
  const currentMonth = to.slice(0, 7)
  const weekMonths = [...new Set([dates[0].slice(0, 7), currentMonth])]
  void Promise.all(weekMonths.map((key) => Promise.all([store.listMonth(key), store.listPointCards(key)] as const))).then((rows) => {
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
  if (economy) void Promise.all([monthFrom.slice(0, 7), currentMonth].map((key) => readAccounts(economy, key))).then((rows) => {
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
  // 队伍可独立展示，只有目标进度需要同时拿到档案和目标。
  const profilesRead = props.characters.list().then(profiles => {
    if (request === growthSequence) {
      rosterError.value = false
      roster.value = profiles.map(({ draft }) => draft)
    }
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
    growthError.value = false
    growth.value = { total: records.length, characters: profiles.length, complete: records.length - activeGoals.length, activeGoals }
  } catch {
    if (request === growthSequence) {
      growth.value = undefined
      growthError.value = true
    }
  }
}

function reload() {
  if (document.hidden || !props.store) return
  void refreshGrowth()
  refreshRecent()
  void refreshStock()
}
const timer = window.setInterval(reload, 30000)
document.addEventListener('visibilitychange', reload)
onUnmounted(() => {
  window.clearInterval(timer)
  document.removeEventListener('visibilitychange', reload)
})

reload()
</script>

<template>
  <div class="overview-page">
    <PageHeading :title="t('nav.overview')" :description="store ? dateLabel : undefined" />
    <SurfacePanel v-if="!store" class="fantasy-panel">
      <EmptyState :title="t('fantasy.desk.desktop')" :description="t('fantasy.desk.desktopHint')" />
    </SurfacePanel>
    <template v-else>
      <FantasySummary class="overview-summary">
        <div class="summary-stats">
          <div class="stat">
            <img :src="goldIcon" alt="" />
            <span>{{ t('fantasy.panorama.net') }}</span>
            <span class="amount" v-tooltip="latest ? coin(latest.net) : undefined">{{ latest ? ledgerCoins(latest.net) : '—' }}</span>
            <small>{{ latest ? t('fantasy.panorama.dailyCount', { n: latest.count }) : '—' }}</small>
          </div>
          <div class="stat">
            <img :src="timeIcon" alt="" />
            <span>{{ t('fantasy.panorama.todayTime') }}</span>
            <span class="amount">{{ week && todayTime ? clockLabel(todayTime.seconds) : '—' }}</span>
            <small>{{ week && todayTime ? t('fantasy.desk.estimate') + ' ' + ledgerCoins(todayTime.cost) : '—' }}</small>
          </div>
          <div class="stat">
            <img :src="stockIcon" alt="" />
            <span>{{ t('fantasy.desk.stock') }}</span>
            <Button v-if="stockError" size="sm" @click="refreshStock">{{ t('common.retry') }}</Button>
            <template v-else>
              <span class="amount">{{ inventory ? t('fantasy.panorama.items', { n: numberFormat.format(inventory.quantity) }) : '—' }}</span>
              <small>{{ inventory ? t('fantasy.panorama.types', { n: inventory.kinds }) : '—' }}</small>
            </template>
          </div>
        </div>
      </FantasySummary>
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
                <img :src="currency === 'coin' ? goldIcon : yuanIcon" alt="" />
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
      <SurfacePanel v-if="recent.length && !recentAccountError" as="section" class="recent fantasy-panel" :aria-label="t('fantasy.desk.recent')">
        <header><h2><NotebookIcon class="zj-icon" />{{ t('fantasy.desk.recent') }}</h2>
          <Button size="sm" variant="ghost" @click="emit('openAccounts')">{{ t('fantasy.panorama.viewAll') }} →</Button>
        </header>
        <RecentTransactions :entries="recent" :roster="rosterError ? [] : roster ?? []" @open="emit('openAccounts')" />
      </SurfacePanel>
    </template>
  </div>
</template>

<style scoped>
.overview-page {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--zj-page-gap);
  container: overview / inline-size;
  --gain: var(--zj-status-success-ink);
  --loss: var(--zj-status-danger-ink);
  --zj-panel-padding: 13px 16px;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.overview-page :deep(.heading-copy) { flex-basis: auto; }
.overview-summary { --summary-art: url('./highlands.svg'); --summary-width: clamp(600px, 72cqi, 880px); }
.overview-summary .summary-stats { grid-template-columns: repeat(3, minmax(0, 1fr)); }
strong, h2 { font-weight: 400; }
small, .amounts { font-size: var(--zj-text-caption); color: var(--zj-muted); }
h2, p { margin: 0; }
.dashboard { display: grid; gap: 12px; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); }
.dashboard header, .recent header, h2, .currency, .amounts {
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
.members, .targets { display: grid; gap: 4px; margin-top: 8px; }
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
@container overview (max-width: 810px) {
  .dashboard { grid-template-columns: minmax(0, 1.18fr) minmax(0, 1fr); }
  .dashboard > section { padding: 11px; }
}
@container overview (max-width: 705px) {
  .dashboard { grid-template-columns: minmax(0, 1fr); }
}
@media (max-height: 700px) {
  .overview-page { --zj-panel-padding: 9px 13px; }
  .dashboard { gap: 9px; }
  .member { padding: 4px 6px; row-gap: 0; }
  .members, .targets { max-height: 143px; gap: 3px; margin-top: 4px; }
  .targets button { padding-block: 4px; gap: 6px; }
  .avatar { width: 31px; height: 31px; }
  .dashboard header { min-height: 28px; }
}
</style>
