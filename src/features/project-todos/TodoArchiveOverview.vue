<script setup lang="ts">
import { computed, ref } from 'vue'
import type { TodoArchiveStats } from '../../contracts/project-todos'
import { activeLocale, t } from '../../localization'
import { IconButton, SurfacePanel, ZhijianIcons } from '../../ui'

const props = defineProps<{ stats?: TodoArchiveStats; loading: boolean }>()
const month = defineModel<string>('month', { required: true })
const project = defineModel<string>('project', { required: true })
const dots = ref(true)
const months = computed(() => [...(props.stats?.months ?? [])].reverse())
const peak = computed(() => Math.max(0, ...months.value.map(item => item.count)))
const step = computed(() => Math.max(1, Math.ceil(peak.value / 40)))
const peakMonth = computed(() => months.value.find(item => item.count === peak.value)?.month)
const years = computed(() => new Set(months.value.map(item => item.month.slice(0, 4))))
const number = computed(() => new Intl.NumberFormat(activeLocale.value, { notation: 'compact', maximumFractionDigits: 1 }))
const monthFormat = computed(() => new Intl.DateTimeFormat(activeLocale.value, { month: 'short', timeZone: 'UTC' }))
const total = computed(() => props.stats?.total ?? 0)
const remainder = computed(() => total.value - (props.stats?.projects ?? []).reduce((sum, row) => sum + row.count, 0))
const percent = computed(() => new Intl.NumberFormat(activeLocale.value, { style: 'percent', maximumFractionDigits: 1 }))
const projects = computed(() => {
  let start = 0
  return (props.stats?.projects ?? []).map((item, i) => {
    const size = item.count / total.value * 100
    const gap = Math.min(.7, size * .15)
    const slice = { ...item, size: size - gap, offset: start, color: 'var(--project-' + i + ')', percent: percent.value.format(size / 100) }
    start += size
    return slice
  })
})
const emptyLabel = computed(() => t(props.loading ? 'todos.archiveLoading' : 'todos.archiveNoStats'))
function selectProject(id: string) {
  project.value = project.value === id ? '' : id
}
</script>

<template>
  <div class="archive-summary" :aria-busy="loading">
    <SurfacePanel variant="quiet" class="chart">
      <header>
        <h3><ZhijianIcons.ChartColumnIcon />{{ t('todos.archiveOverview') }}</h3>
        <small>{{ years.size === 1 ? months[0]?.month.slice(0, 4) : '' }} {{ t('todos.archiveMonthly') }}</small>
        <div class="switch">
          <IconButton v-for="mode in [false, true]" :key="String(mode)" size="sm" :aria-pressed="mode === dots"
            :icon="mode ? ZhijianIcons.BlocksIcon : ZhijianIcons.ChartColumnIcon"
            :label="t(mode ? 'todos.archiveDots' : 'todos.archiveBars')" :title="t(mode ? 'todos.archiveDots' : 'todos.archiveBars')" @click="dots = mode" />
        </div>
      </header>
      <div class="chart-body">
        <div class="metric">
          <small>{{ t('todos.archiveCumulative') }}</small>
          <span class="number" :title="String(total)">{{ stats ? number.format(total) : '—' }}</span>
          <template v-if="peakMonth">
            <span class="peak">{{ t('todos.archivePeak', { month: monthFormat.format(new Date(peakMonth + '-01T00:00:00Z')) }) }}</span>
            <small>{{ t('todos.archiveCount', { count: peak }) }}</small>
          </template>
        </div>
        <div v-if="months.length" class="series">
          <ol :aria-label="t('todos.archiveMonthly')">
            <li v-for="item in months" :key="item.month">
              <button type="button" :aria-pressed="month === item.month" :class="{ high: item.count === peak }"
                :title="item.month + ' · ' + item.count" :aria-label="item.month + ' · ' + item.count"
                @click="month = month === item.month ? '' : item.month">
                <span :class="{ compact: item.count > 999 }">{{ number.format(item.count) }}</span>
                <svg v-if="dots" viewBox="0 0 32 80" aria-hidden="true">
                  <circle v-for="n in 40" :key="n" :cx="4 + (n - 1) % 4 * 8" :cy="76 - Math.floor((n - 1) / 4) * 8"
                    r="2.4" :class="{ filled: (n - 1) * step < item.count }" />
                </svg>
                <span v-else class="bar" :style="{ height: Math.max(3, item.count / peak * 95) + '%' }" />
                <span class="tick">{{ years.size > 1 ? item.month.slice(2).replace('-', '/') : item.month.slice(5) }}</span>
              </button>
            </li>
          </ol>
          <small v-if="dots && step > 1" class="scale">{{ t('todos.archiveScale', { count: step }) }}</small>
        </div>
        <small v-else class="empty">{{ emptyLabel }}</small>
      </div>
    </SurfacePanel>

    <SurfacePanel variant="quiet" class="chart distribution">
      <header>
        <h3><ZhijianIcons.FolderIcon />{{ t('todos.archiveBreakdown') }}</h3>
        <small>{{ t('todos.archiveShare') }}</small>
      </header>
      <div v-if="projects.length && total" class="chart-body">
        <div class="ring" aria-hidden="true">
          <svg viewBox="0 0 120 120">
            <circle cx="60" cy="60" r="50" />
            <circle v-for="slice in projects" :key="slice.id" cx="60" cy="60" r="50" pathLength="100"
              :stroke-dasharray="slice.size + ' 100'" :stroke-dashoffset="-slice.offset" :style="{ stroke: slice.color }"
              :opacity="!project || project === slice.id ? 1 : .35" @click="selectProject(slice.id)" />
          </svg>
          <span>{{ projects.length }}{{ remainder > 0 ? '+' : '' }}<small>{{ t('todos.archiveProjectCount') }}</small></span>
        </div>
        <ol class="legend" :aria-label="t('todos.archiveByProject')">
          <li v-for="item in projects" :key="item.id">
            <button type="button" :aria-pressed="project === item.id" :title="item.title + ' · ' + item.count" @click="selectProject(item.id)">
              <i :style="{ background: item.color }" /><span>{{ item.title }}</span>
              <span>{{ item.count }}</span><small>{{ item.percent }}</small>
            </button>
          </li>
          <li v-if="remainder > 0" class="other">
            <i /><span>{{ t('todos.archiveOthers') }}</span><span>{{ remainder }}</span><small>{{ percent.format(remainder / total) }}</small>
          </li>
        </ol>
      </div>
      <small v-else class="empty">{{ emptyLabel }}</small>
    </SurfacePanel>
  </div>
</template>

<style scoped>
.archive-summary {
  display: grid;
  grid-template-columns: minmax(0, 1.75fr) minmax(315px, 1fr);
  gap: var(--gap);
  block-size: clamp(184px, 26dvh, 230px);
  --zj-panel-padding: clamp(12px, 1.4vw, 18px);
}
.chart { display: flex; flex-direction: column; min-block-size: 0; gap: 10px; }
header, h3, .chart-body, .switch { display: flex; align-items: center; gap: 10px; }
h3 { margin: 0 auto 0 0; font-size: var(--zj-text-section, 15px); white-space: nowrap; }
h3 svg { box-sizing: content-box; padding: 6px; background: var(--zj-control-track); border-radius: 8px; }
small, .tick { font-size: var(--zj-text-caption, 12px); color: var(--zj-ui-muted); }
.switch { gap: 2px; background: var(--zj-control-track); border-radius: 9px; padding: 2px; }
.switch [aria-pressed=true] { background: var(--archive-face); box-shadow: var(--zj-compact-shadow); }
.chart-body { flex: 1; align-items: stretch; min-block-size: 0; gap: clamp(12px, 1.5vw, 23px); }
.metric { display: flex; flex-direction: column; justify-content: center; align-items: start; gap: 4px; min-inline-size: 6rem; }
.number { font-size: clamp(36px, 4.5vw, 58px); letter-spacing: -.05em; line-height: 1.08; }
.peak { padding: 2px 8px; margin-top: 4px; border-radius: 6px; background: var(--zj-status-pending-surface); color: var(--zj-status-pending-ink); font-size: var(--zj-text-caption, 12px); }
.empty { margin: auto; }
button { font: inherit; color: inherit; border: 0; background: transparent; padding: 0; cursor: pointer; border-radius: 7px; }
button:focus-visible { outline: 2px solid var(--zj-focus); outline-offset: -2px; }
button:hover, button[aria-pressed=true] { background: var(--zj-control-track); }
button[aria-pressed=true] { box-shadow: inset 0 0 0 1px var(--zj-focus); }
ol { padding: 0; margin: 0; min-inline-size: 0; list-style: none; }
.series { display: flex; flex: 1; flex-direction: column; min-inline-size: 0; }
.series ol { display: flex; min-block-size: 0; flex: 1; overflow-x: auto; justify-content: safe center; }
.series li { flex: 1 0 32px; max-inline-size: 60px; min-block-size: 0; }
.series button { display: grid; grid-template-rows: 18px minmax(0, 1fr) 17px; justify-items: center; gap: 4px; inline-size: 100%; block-size: 100%; font-size: var(--zj-text-caption, 12px); }
.series svg { min-block-size: 0; inline-size: 94%; block-size: 100%; max-inline-size: 46px; }
.series circle { fill: var(--zj-control-track); }
.series .filled { fill: var(--dot, var(--project-0)); }
.high { --dot: var(--project-1); }
.high span:first-child { color: var(--zj-status-success-ink); background: var(--zj-status-success-surface); border-radius: 5px; padding-inline: 4px; }
.tick { font-size: var(--zj-text-fine, 11px); }
.compact { font-size: 10px; }
.scale { text-align: end; font-size: var(--zj-text-fine, 11px); }
.bar { align-self: end; position: relative; inline-size: min(50%, 22px); background: var(--dot, var(--project-0)); border-radius: 2px; }
.bar::before, .bar::after { content: ''; position: absolute; }
.bar::before { inset: -4px -2px 100% 2px; background: color-mix(in srgb, var(--dot, var(--project-0)), white 32%); transform: skewX(-45deg); }
.bar::after { inset: -2px -4px 2px 100%; background: color-mix(in srgb, var(--dot, var(--project-0)), black 18%); transform: skewY(-45deg); }
.ring { width: 40%; display: grid; place-items: center; position: relative; flex: none; }
.ring svg { position: absolute; width: 100%; height: 100%; transform: rotate(-90deg); fill: none; stroke-width: 15; stroke: var(--zj-control-track); }
.ring circle:not(:first-child) { cursor: pointer; }
.ring circle:not(:first-child):hover { stroke-width: 18; }
.ring span { display: grid; justify-items: center; font-size: 26px; line-height: 1.2; pointer-events: none; }
.legend { flex: 1; overflow-y: auto; align-content: safe center; }
.legend button, .other { display: grid; grid-template-columns: 8px 1fr auto 3.2em; gap: 7px; align-items: center; padding: 3px 5px; text-align: end; width: 100%; font-size: var(--zj-text-control, 13px); min-block-size: 25px; }
.legend span:first-of-type { text-align: start; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.legend i { background: var(--zj-control-track); inline-size: 8px; block-size: 8px; border-radius: 3px; }
@media (max-width: 1010px) {
  .archive-summary { grid-template-columns: minmax(0, 1fr) 190px; }
  .ring, header small { display: none; }
  .chart-body { gap: 6px; }
  .legend button, .other { font-size: var(--zj-text-caption, 12px); gap: 4px; padding-inline: 3px; }
  .metric { min-inline-size: 76px; }
  .series li { flex-basis: 26px; }
}
@media (max-height: 730px) {
  .archive-summary { block-size: 168px; --zj-panel-padding: 10px 13px; }
  .chart { gap: 6px; }
  .legend button, .other { min-block-size: 22px; padding-block: 2px; }
  .metric { gap: 1px; }
  .number { font-size: 36px; }
}
@media (max-width: 665px) {
  .archive-summary { grid-template-columns: 1fr; block-size: auto; }
  .chart { block-size: 172px; }
}
</style>
