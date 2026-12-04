<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'

import type { EarningsStore } from '../../../contracts/earnings'
import { Button, EmptyState, PageHeading, SurfacePanel } from '../../../ui'
import { isEarningsMonth, ledgerErrorMessage, numberFormat, today } from '../earnings-ledger'
import { buildOverview } from './overview'

const props = defineProps<{ store?: EarningsStore }>()
const emit = defineEmits<{ openLedger: [] }>()
const month = ref(today().slice(0, 7))
const loaded = shallowRef<ReturnType<typeof buildOverview>>()
const loading = ref(false)
const warning = ref('')
let sequence = 0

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
  warning.value = ''
  loading.value = false
  if (!props.store || !isEarningsMonth(value)) return
  loading.value = true
  try {
    const [entries, cards] = await Promise.all([props.store.listMonth(value), props.store.listPointCards(value)])
    if (request === sequence) loaded.value = buildOverview(entries, cards, value)
  } catch (error) {
    if (request === sequence) warning.value = ledgerErrorMessage(error) || '无法读取本机经营统计，请重新读取。'
  } finally {
    if (request === sequence) loading.value = false
  }
}

function chartHeight(value: bigint, peak: bigint) {
  return value === 0n ? 0 : Math.max(1, Number((value < 0n ? -value : value) * 5700n / peak) / 100)
}

watch(month, refresh, { immediate: true })
</script>

<template>
  <div class="workbench-view overview-page">
    <PageHeading title="总览" description="按账目月份查看收益、日净额趋势和已结束的点卡成本。录入操作仍在收益账本。">
      <template #actions><Button @click="emit('openLedger')">打开收益账本</Button></template>
    </PageHeading>
    <SurfacePanel v-if="!store" variant="quiet" class="overview-panel">
      <EmptyState title="本机经营统计" description="请在 Aye 桌面应用中查看已保存的收益账本与点卡数据。" />
    </SurfacePanel>
    <template v-else>
      <div class="overview-controls">
        <label class="zj-field">
          <span class="zj-field-label">统计月份</span>
          <input v-model="month" class="zj-field-control" type="month" />
        </label>
        <Button :loading="loading" @click="refresh">重新读取</Button>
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
    </template>
  </div>
</template>

<style scoped>
.overview-page, .overview-panel, .overview-metric { display: grid; gap: 12px; }
.overview-panel, .overview-metric { padding: 16px; overflow-wrap: anywhere; }
.overview-panel :is(h2, p), .overview-metric p { margin: 0; }
.overview-panel h2 { font-size: 17px; font-weight: 400; }
.overview-metric p:last-child { font-size: 20px; font-variant-numeric: tabular-nums; }
.overview-metric small { font-size: 12px; }
.overview-controls { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; }
.overview-metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 160px), 1fr)); gap: 10px; }
.overview-chart { width: min(100%, 580px); max-height: 230px; justify-self: start; }
.overview-chart text { fill: currentColor; font-size: 8px; }
.overview-baseline { stroke: var(--zj-muted); stroke-width: .5; }
.overview-positive { fill: #30765f; }
.overview-negative { fill: #a94a41; }
.overview-table { table-layout: fixed; width: 100%; margin-block-start: 8px; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.overview-table :is(th, td) { padding: 6px; border-block-end: 1px solid var(--zj-border); text-align: end; overflow-wrap: anywhere; font-weight: 400; }
.overview-table th:first-child { text-align: start; }
</style>
