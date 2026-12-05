<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'

import type { CharacterDraft, CharacterStore } from '../../../contracts/characters'
import type { AccountEntry, EconomyStore } from '../../../contracts/economy'
import type { GoalStore } from '../../../contracts/goals'
import type { EarningsEntry, EarningsStore, PointCardMonth } from '../../../contracts/earnings'
import { Button, EmptyState, PageHeading, SurfacePanel } from '../../../ui'
import { isEarningsMonth, ledgerErrorMessage, numberFormat, today } from '../earnings-ledger'
import { accountTotals, formatMoney } from '../economy/money'
import { characterProgress, comboProgress } from '../goals/progress'
import { buildOverview, buildRecentWeek, recentOverviewRanges } from './overview'

const props = defineProps<{ store?: EarningsStore; economy?: EconomyStore; goals?: GoalStore; characters?: CharacterStore }>()
const emit = defineEmits<{ openLedger: []; openAccounts: []; openGoals: []; openWarehouse: []; openCharacters: [] }>()
const month = ref(today().slice(0, 7))
const loaded = shallowRef<ReturnType<typeof buildOverview>>()
const account = shallowRef<ReturnType<typeof accountTotals>>()
const growth = shallowRef<{ total: number; complete: number; characters: number; activeGoals: string[]; roster: CharacterDraft[] }>()
const week = shallowRef<ReturnType<typeof buildRecentWeek>>()
const recentAccount = shallowRef<ReturnType<typeof accountTotals>>()
const recentWarning = ref('')
const recentAccountError = ref(false)
const rosterByServer = computed(() => {
  const groups = new Map<string, CharacterDraft[]>()
  for (const draft of growth.value?.roster ?? []) {
    const server = draft.server || '未录服务器'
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
    { label: '实际收入', value: totals.incomeCoins },
    { label: '实际支出', value: totals.expenseCoins },
    { label: '实际净收益', value: totals.netCoins },
    { label: '点卡预估', value: estimatedCoins },
  ]
})

async function refresh() {
  const value = month.value
  const request = ++sequence
  loaded.value = undefined
  account.value = undefined
  accountError.value = false
  warning.value = ''
  loading.value = false
  const { store, economy } = props
  if (!store || !isEarningsMonth(value)) return
  loading.value = true
  if (economy) void readMonth(accountReads, value, () => economy.listAccount(value)).then((rows) => {
    if (request === sequence) account.value = accountTotals(rows)
  }).catch(() => { if (request === sequence) accountError.value = true })
  try {
    const [entries, cards] = await readMonth(ledgerReads, value, () => Promise.all([store.listMonth(value), store.listPointCards(value)]))
    if (request === sequence) loaded.value = buildOverview(entries, cards, value)
  } catch (error) {
    if (request === sequence) warning.value = ledgerErrorMessage(error) || '无法读取本机经营统计，请重新读取。'
  } finally {
    if (request === sequence) loading.value = false
  }
}

let recentSequence = 0
function refreshRecent() {
  const store = props.store
  if (!store) return
  const request = ++recentSequence
  const { dates, monthFrom, to } = recentOverviewRanges(today())
  const currentMonth = to.slice(0, 7)
  const weekMonths = [...new Set([dates[0].slice(0, 7), currentMonth])]
  recentWarning.value = ''
  recentAccountError.value = false
  void Promise.all(weekMonths.map((key) => readMonth(ledgerReads, key, () => Promise.all([store.listMonth(key), store.listPointCards(key)])))).then((rows) => {
    if (request === recentSequence) week.value = buildRecentWeek(rows.flatMap(([entries]) => entries), rows.map(([, cards]) => cards), dates)
  }).catch(() => { if (request === recentSequence) { week.value = undefined; recentWarning.value = '无法读取近一周数据。' } })
  const economy = props.economy
  if (economy) void Promise.all([monthFrom.slice(0, 7), currentMonth].map((key) => readMonth(accountReads, key, () => economy.listAccount(key)))).then((rows) => {
    if (request === recentSequence) recentAccount.value = accountTotals(rows.flat().filter(({ day }) => day >= monthFrom && day <= to))
  }).catch(() => { if (request === recentSequence) { recentAccount.value = undefined; recentAccountError.value = true } })
}

let growthSequence = 0
async function refreshGrowth() {
  if (!props.goals || !props.characters) return
  const request = ++growthSequence
  growth.value = undefined
  growthError.value = false
  try {
    const [records, profiles] = await Promise.all([props.goals.list(), props.characters.list()])
    if (request !== growthSequence) return
    const roster = profiles.filter(({ draft }) => !draft.archived).map(({ draft }) => draft)
    const activeGoals = records.filter(({ draft, progressHundredths }) => draft.kind === 'manual'
      ? progressHundredths < draft.targetHundredths : !(draft.kind === 'combo' ? comboProgress(draft, profiles) : characterProgress(draft, profiles)).completed).map(({ draft }) => draft.name)
    growth.value = { total: records.length, characters: roster.length, complete: records.length - activeGoals.length, activeGoals, roster }
  } catch { if (request === growthSequence) growthError.value = true }
}

function reload() {
  void refresh()
  void refreshGrowth()
  refreshRecent()
}

function chartHeight(value: bigint, peak: bigint) {
  return value === 0n ? 0 : Math.max(1, Number((value < 0n ? -value : value) * 5700n / peak) / 100)
}

watch(month, refresh, { immediate: true })
void refreshGrowth()
refreshRecent()
</script>

<template>
  <div class="workbench-view overview-page">
    <PageHeading title="总览" />
    <SurfacePanel v-if="!store" variant="quiet" class="overview-panel">
      <EmptyState title="本机经营统计" description="请在 Aye 桌面应用中查看已保存的收益账本与点卡数据。" />
    </SurfacePanel>
    <template v-else>
      <section class="overview-periods" aria-label="周月统计与快捷操作">
        <SurfacePanel as="section" variant="quiet" class="overview-panel" aria-labelledby="overview-week-title">
          <h2 id="overview-week-title">近一周</h2>
          <p v-if="recentWarning" role="alert">{{ recentWarning }}</p>
          <p v-else-if="!week" role="status">正在读取…</p>
          <dl v-else class="overview-strip">
            <div><dt>速记净额</dt><dd>{{ numberFormat.format(week.net) }} 币</dd></div>
            <div><dt>已记录在线时长（按角色累计）</dt><dd>{{ Math.floor(week.seconds / 3600) }} 小时 {{ Math.floor(week.seconds / 60) % 60 }} 分</dd></div>
            <div><dt>预计点卡消耗</dt><dd>{{ numberFormat.format(week.cost) }} 币</dd></div>
            <div><dt>进行中目标</dt><dd>{{ growth ? `${growth.activeGoals.length} 项` : '—' }}</dd></div>
          </dl>
        </SurfacePanel>
        <SurfacePanel v-if="economy" as="section" variant="quiet" class="overview-panel" aria-labelledby="overview-recent-title">
          <h2 id="overview-recent-title">近一个月</h2>
          <p v-if="recentAccountError" role="alert">无法读取近期账号收支。</p>
          <p v-else-if="!recentAccount" role="status">正在读取…</p>
          <dl v-else class="overview-strip">
            <div v-for="currency in (['coin', 'cny'] as const)" :key="currency">
              <dt>{{ currency === 'coin' ? '梦幻币' : '人民币' }}</dt>
              <dd><small>收入</small> {{ formatMoney(recentAccount[currency].income, currency) }}</dd>
              <dd><small>支出</small> {{ formatMoney(recentAccount[currency].expense, currency) }}</dd>
            </div>
          </dl>
        </SurfacePanel>
        <SurfacePanel as="section" variant="quiet" class="overview-panel" aria-labelledby="overview-shortcuts-title">
          <h2 id="overview-shortcuts-title">快捷操作</h2>
          <div class="overview-shortcuts">
            <Button @click="emit('openLedger')">打开收益账本</Button>
            <Button v-if="economy" @click="emit('openAccounts')">账号记账</Button>
            <Button v-if="economy" @click="emit('openWarehouse')">仓库</Button>
            <Button v-if="characters" @click="emit('openCharacters')">角色档案</Button>
          </div>
        </SurfacePanel>
      </section>
      <div class="overview-middle">
        <SurfacePanel as="section" variant="quiet" class="overview-panel" aria-labelledby="overview-trend-title">
          <h2 id="overview-trend-title">收益趋势</h2>
          <p v-if="recentWarning">{{ recentWarning }}</p>
          <template v-else-if="week">
            <p v-if="!week.net">近七天没有物品速记收入。</p>
            <template v-else>
              <svg class="overview-chart" viewBox="0 0 310 92" aria-hidden="true">
                <path d="M0 64 H310" class="overview-baseline" />
                <g v-for="(row, index) in week.days" :key="row.day">
                  <rect v-if="row.value" class="overview-positive" :x="22 + index * 44 - 8" :y="64 - chartHeight(row.value, week.peak)" rx="2" width="16" :height="chartHeight(row.value, week.peak)" />
                  <text :x="22 + index * 44" y="81" text-anchor="middle">{{ row.day.slice(5).replace('-', '/') }}</text>
                </g>
              </svg>
              <details><summary>近七天速记明细</summary><ul><li v-for="row in week.days" :key="row.day">{{ row.day }} · {{ numberFormat.format(row.value) }} 币</li></ul></details>
            </template>
          </template>
          <p v-else role="status">正在读取…</p>
        </SurfacePanel>
        <SurfacePanel v-if="goals && characters" as="section" variant="quiet" class="overview-panel" aria-label="养成进度">
          <div class="overview-card-head"><h2>目标</h2><Button size="sm" @click="emit('openGoals')">打开目标</Button></div>
          <p v-if="growthError" role="alert">无法读取角色或目标进度。</p>
          <template v-else-if="growth">
            <p>{{ growth.characters }} 个未归档角色 · {{ growth.complete }} / {{ growth.total }} 项目标达标</p>
            <ul v-if="growth.activeGoals.length" class="overview-roster"><li v-for="(name, index) in growth.activeGoals.slice(0, 5)" :key="index">{{ name }}</li></ul>
            <p v-else>暂无进行中的目标。</p>
          </template>
          <p v-else role="status">正在读取角色与目标…</p>
        </SurfacePanel>
      </div>
      <SurfacePanel v-if="characters" as="section" variant="quiet" class="overview-panel" aria-labelledby="overview-team-title">
        <div class="overview-card-head"><h2 id="overview-team-title">我的队伍</h2><Button size="sm" @click="emit('openCharacters')">管理角色</Button></div>
        <p v-if="growthError">无法读取角色。</p>
        <p v-else-if="!growth" role="status">正在读取角色…</p>
        <p v-else-if="!rosterByServer.size">暂无使用中的角色。</p>
        <div v-else class="overview-metrics" aria-label="按服务器展示角色">
          <section v-for="[server, members] in rosterByServer" :key="server" class="overview-team">
            <h3>{{ server }}</h3>
            <ul class="overview-roster"><li v-for="member in members" :key="member.id">{{ member.name }}<small>{{ [member.school, member.level === null ? '' : `${member.level} 级`].filter(Boolean).join(' · ') }}</small></li></ul>
          </section>
        </div>
      </SurfacePanel>
      <div class="overview-controls">
        <label class="zj-field">
          <span class="zj-field-label">统计月份</span>
          <input v-model="month" class="zj-field-control" type="month" />
        </label>
        <Button :loading="loading" @click="reload">重新读取</Button>
      </div>
      <p v-if="warning" role="alert">{{ warning }}</p>
      <p v-else-if="loading" role="status">正在读取本机经营数据…</p>
      <p v-else-if="!isEarningsMonth(month)">请选择有效的统计月份。</p>
      <template v-if="loaded">
        <section class="overview-metrics" aria-label="月度经营汇总">
          <SurfacePanel v-for="metric in metrics" :key="metric.label" class="overview-metric" variant="quiet">
            <p>{{ metric.label }}</p><p>{{ numberFormat.format(metric.value) }} <small>币</small></p>
          </SurfacePanel>
        </section>
        <SurfacePanel as="section" class="overview-panel" variant="quiet" aria-label="日净收益趋势">
          <h2>日净收益</h2>
          <p v-if="!loaded.totals.count">本月尚无账目。</p>
          <template v-else>
            <p>{{ loaded.totals.count }} 笔账目 · 横轴为日期，零线上方为正、下方为负。</p>
            <svg class="overview-chart" viewBox="0 0 310 145" aria-hidden="true">
              <path d="M0 64 H310" class="overview-baseline" />
              <g v-for="row in loaded.days" :key="row.day">
                <rect v-if="row.net" :class="row.net > 0n ? 'overview-positive' : 'overview-negative'"
                  :x="((row.day - .5) * 310 / loaded.days.length) - 2.5" :y="row.net > 0n ? 64 - chartHeight(row.net, loaded.peak) : 64"
                  width="5" :height="chartHeight(row.net, loaded.peak)" rx="1" />
                <text v-if="row.day === 1 || row.day % 5 === 0" :x="(row.day - .5) * 310 / loaded.days.length" y="137" text-anchor="middle">{{ row.day }}</text>
              </g>
            </svg>
            <details>
              <summary>查看每日收支明细</summary>
              <table class="overview-table">
                <thead><tr><th scope="col">日期</th><th scope="col">收入（币）</th><th scope="col">支出（币）</th><th scope="col">净额（币）</th></tr></thead>
                <tbody><tr v-for="row in loaded.days" :key="row.day"><th scope="row">{{ row.day }} 日</th><td>{{ numberFormat.format(row.income) }}</td><td>{{ numberFormat.format(row.expense) }}</td><td>{{ numberFormat.format(row.net) }}</td></tr></tbody>
              </table>
            </details>
          </template>
        </SurfacePanel>
        <SurfacePanel as="section" variant="quiet" class="overview-panel" aria-label="点卡口径">
          <h2>点卡与账目分开计算</h2>
          <p>本月 {{ loaded.completeSessions }} 条已结束记录。当前 {{ loaded.active }} 个角色仍在计时，不计入预估。点卡预估不视为已付支出，不从实际净收益中扣除。</p>
        </SurfacePanel>
      </template>
      <SurfacePanel v-if="economy && isEarningsMonth(month)" as="section" class="overview-panel" variant="quiet" aria-label="账号独立收支">
        <div class="overview-controls"><h2>账号独立收支</h2><Button @click="emit('openAccounts')">打开账号</Button></div>
        <p v-if="accountError" role="alert">无法读取本月账号收支。</p>
        <p v-else-if="!account" role="status">正在读取账号…</p>
        <table v-else class="overview-table">
          <thead><tr><th scope="col">币种</th><th scope="col">净收入（扣手续费）</th><th scope="col">支出</th><th scope="col">净额</th></tr></thead>
          <tbody>
            <tr v-for="currency in (['coin', 'cny'] as const)" :key="currency">
              <th scope="row">{{ currency === 'coin' ? '梦幻币' : '人民币' }}</th>
              <td>{{ formatMoney(account[currency].income, currency) }}</td><td>{{ formatMoney(account[currency].expense, currency) }}</td>
              <td>{{ formatMoney(account[currency].income - account[currency].expense, currency) }}</td>
            </tr>
          </tbody>
        </table>
      </SurfacePanel>
    </template>
  </div>
</template>

<style scoped>
.overview-page, .overview-panel, .overview-metric { display: grid; gap: 12px; }
.overview-page { container: overview / inline-size; }
.overview-panel, .overview-metric { align-content: start; padding: 16px; overflow-wrap: anywhere; }
.overview-panel :is(h2, p), .overview-metric p { margin: 0; }
.overview-panel h2 { font-size: 17px; font-weight: 400; }
.overview-metric p:last-child { font-size: 20px; font-variant-numeric: tabular-nums; }
.overview-metric small { font-size: 12px; }
.overview-controls { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; }
.overview-metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 160px), 1fr)); gap: 10px; }
.overview-periods, .overview-middle { display: grid; gap: 12px; }
.overview-strip { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 105px), 1fr)); gap: 8px; margin: 0; }
.overview-strip dt, .overview-strip small, .overview-roster small { color: var(--zj-muted); }
.overview-strip dd { margin: 3px 0 0; font-variant-numeric: tabular-nums; }
.overview-shortcuts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 110px), 1fr)); gap: 7px; }
.overview-card-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.overview-team { padding: 10px; border: 1px solid var(--zj-border); border-radius: var(--zj-radius); }
.overview-team h3 { margin: 0 0 6px; font-size: 14px; }
.overview-roster { list-style: none; display: grid; gap: 5px; margin: 0; padding: 0; }
.overview-roster li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 5px; }
@container overview (min-width: 650px) {
  .overview-periods { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .overview-middle { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
.overview-chart { width: min(100%, 580px); max-height: 230px; justify-self: start; }
.overview-chart text { fill: currentColor; font-size: 8px; }
.overview-baseline { stroke: var(--zj-muted); stroke-width: .5; }
.overview-positive { fill: #30765f; }
.overview-negative { fill: #a94a41; }
.overview-table { table-layout: fixed; width: 100%; margin-block-start: 8px; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.overview-table :is(th, td) { padding: 6px; border-block-end: 1px solid var(--zj-border); text-align: end; overflow-wrap: anywhere; font-weight: 400; }
.overview-table th:first-child { text-align: start; }
</style>
