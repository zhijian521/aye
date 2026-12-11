<script setup lang="ts">
import { ChevronLeftIcon, ChevronRightIcon } from './icons'
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import Button from './Button.vue'
import SelectField from './SelectField.vue'
import type { DatePickerLabels } from './date-time-field-types'

const props = defineProps<{ field: HTMLInputElement; type: 'date' | 'month' | 'time'; value: string; min: string; max: string; step: string; locale?: string; labels?: DatePickerLabels }>()
const emit = defineEmits<{ choose: [value: string]; cancel: [] }>()
const pad = (n: number) => String(n).padStart(2, '0')
const now = new Date()
const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
const fallback = props.type === 'month' ? today.slice(0, 7) : today
const initial = props.type === 'time' ? today : props.value || (props.min && fallback < props.min ? props.min : props.max && fallback > props.max ? props.max : fallback)
const [y, m] = initial.split('-').map(Number)
const year = ref(y)
const month = ref(m)
const localized = computed(() => props.locale && props.locale !== 'zh-CN')
const week = computed(() => {
  if (!localized.value) return ['一', '二', '三', '四', '五', '六', '日']
  const format = new Intl.DateTimeFormat(props.locale, { weekday: 'short', timeZone: 'UTC' })
  return Array.from({ length: 7 }, (_, index) => format.format(dateAt(2024, 1, index + 1)))
})
const monthFormat = computed(() => new Intl.DateTimeFormat(props.locale, { month: 'short', timeZone: 'UTC', calendar: 'gregory' }))
const periodLabel = computed(() => {
  if (!localized.value) return `${year.value} 年${props.type === 'date' ? ` ${month.value} 月` : ''}`
  return new Intl.DateTimeFormat(props.locale, { year: 'numeric', ...(props.type === 'date' && { month: 'long' }),
    timeZone: 'UTC', calendar: 'gregory' }).format(dateAt(year.value, month.value, 1))
})
const grid = useTemplateRef<HTMLElement>('grid')
function dateAt(y: number, m: number, d: number) {
  const date = new Date(0)
  date.setUTCFullYear(y, m - 1, d)
  return date
}
const offset = computed(() => (dateAt(year.value, month.value, 1).getUTCDay() + 6) % 7)
const period = computed(() => `${String(year.value).padStart(4, '0')}-${pad(month.value)}`)
// 候选使用输入框本身的约束判定，不重复实现步长基准及跨午夜的时间范围。
const probe = computed(() => {
  const el = props.field.cloneNode(false) as HTMLInputElement
  el.min = props.min; el.max = props.max; el.step = props.step
  return el
})
function allowed(value: string) {
  probe.value.value = value
  return !!probe.value.value && probe.value.validity.valid
}
const cells = computed(() => Array.from({ length: props.type === 'month' ? 12 : dateAt(year.value, month.value + 1, 0).getUTCDate() }, (_, i) => {
  const value = props.type === 'month' ? `${String(year.value).padStart(4, '0')}-${pad(i + 1)}` : `${period.value}-${pad(i + 1)}`
  return { value, label: props.type === 'month' ? localized.value ? monthFormat.value.format(dateAt(year.value, i + 1, 1)) : `${i + 1} 月` : String(i + 1), disabled: !allowed(value) }
}))
const focusedCell = ref('')
const preferred = computed(() => cells.value.find(c => !c.disabled && c.value === focusedCell.value)?.value ?? cells.value.find(c => !c.disabled && c.value === props.value)?.value ?? cells.value.find(c => !c.disabled && c.value === fallback)?.value ?? cells.value.find(c => !c.disabled)?.value)
// 从目标位置按原生 step 对齐，不逐日扫描；翻页和键盘共用同一合法值。
function selectableAt(date: Date, direction: number) {
  const yy = date.getUTCFullYear()
  if (yy < 1 || yy > 9999) return
  const field = probe.value
  const ym = `${String(yy).padStart(4, '0')}-${pad(date.getUTCMonth() + 1)}`
  field.value = props.type === 'month' ? ym : `${ym}-${pad(date.getUTCDate())}`
  if (direction > 0 && field.validity.rangeUnderflow) field.value = field.min
  if (direction < 0 && field.validity.rangeOverflow) field.value = field.max
  if (field.validity.rangeUnderflow || field.validity.rangeOverflow) return
  if (field.validity.stepMismatch) {
    const before = field.valueAsNumber
    if (direction > 0) field.stepUp()
    else field.stepDown()
    if ((field.valueAsNumber - before) * direction <= 0) return
  }
  const selected = field.valueAsDate
  return selected && selected.getUTCFullYear() <= 9999 && field.validity.valid ? field.value : undefined
}
function adjacentPage(direction: number) {
  // 向前从上一页末尾找，向后从下一页开头找，跨过整页都不可选的月份或年份。
  const edge = props.type === 'month'
    ? dateAt(year.value + direction, direction < 0 ? 12 : 1, 1)
    : dateAt(year.value, month.value + (direction > 0 ? 1 : 0), direction > 0 ? 1 : 0)
  return selectableAt(edge, direction)
}
const previousPage = computed(() => adjacentPage(-1))
const nextPage = computed(() => adjacentPage(1))
async function showPage(value: string | undefined, event?: MouseEvent) {
  if (!value) return
  const pager = event?.currentTarget as HTMLButtonElement | undefined
  const [yy, mm] = value.split('-').map(Number)
  year.value = yy; month.value = mm
  await nextTick()
  if (!pager || pager.disabled) grid.value?.querySelector<HTMLButtonElement>(`[data-value="${value}"]`)?.focus()
}
function navigate(event: KeyboardEvent, index: number) {
  const stride = props.type === 'month' ? 3 : 7
  const delta = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -stride, ArrowDown: stride } as Record<string, number>)[event.key]
  if (!delta) return
  event.preventDefault()
  const target = props.type === 'month' ? dateAt(year.value, index + 1 + delta, 1) : dateAt(year.value, month.value, index + 1 + delta)
  void showPage(selectableAt(target, Math.sign(delta)))
}
const time = props.value || props.min || `${pad(now.getHours())}:${pad(now.getMinutes())}`
const hour = ref(time.slice(0, 2)), minute = ref(time.slice(3, 5)), second = ref(time.slice(6, 8) || '00')
const fraction = ref(time.split('.')[1] ?? '')
const seconds = computed(() => props.step === 'any' || (!!Number(props.step) && Number(props.step) % 60 !== 0) || time.length > 5 || props.min.length > 5 || props.max.length > 5)
const fractions = computed(() => seconds.value && (props.step === 'any' || (!!Number(props.step) && Number(props.step) % 1 !== 0) || [time, props.min, props.max].some(v => v.includes('.'))))
const timeValue = computed(() => `${hour.value}:${minute.value}${seconds.value ? `:${second.value}${fractions.value && fraction.value ? `.${fraction.value}` : ''}` : ''}`)
const options = (count: number) => Array.from({ length: count }, (_, n) => ({ value: pad(n), label: pad(n) }))
const hours = options(24), minutes = options(60)
</script>

<template>
  <template v-if="type === 'time'">
    <div class="picker-heading">{{ labels?.timeHeading ?? '选择时间' }} <span>{{ labels?.timeFormat ?? '24 小时制' }}</span></div>
    <div class="time-columns">
      <SelectField v-model="hour" :label="labels?.hour ?? '时'" :options="hours" data-initial />
      <SelectField v-model="minute" :label="labels?.minute ?? '分'" :options="minutes" />
      <SelectField v-if="seconds" v-model="second" :label="labels?.second ?? '秒'" :options="minutes" />
    </div>
    <label v-if="fractions" class="fraction" @keydown.enter.prevent>{{ labels?.fraction ?? '小数秒' }} <input v-model="fraction" maxlength="3" inputmode="numeric" placeholder="000" /></label>
    <p v-if="!allowed(timeValue)" class="time-hint">{{ labels?.invalidTime ?? '请选择符合范围和步长的时间。' }}</p>
    <div class="picker-footer"><Button size="sm" variant="ghost" @click="emit('cancel')">{{ labels?.cancel ?? '取消' }}</Button><Button size="sm" variant="primary" :disabled="!allowed(timeValue)" @click="emit('choose', timeValue)">{{ labels?.confirm ?? '确定' }}</Button></div>
  </template>
  <template v-else>
    <div class="picker-heading">
      <button type="button" :aria-label="type === 'month' ? labels?.previousYear ?? '上一年' : labels?.previousMonth ?? '上个月'" :disabled="!previousPage" @click="showPage(previousPage, $event)"><ChevronLeftIcon /></button>
      <span aria-live="polite">{{ periodLabel }}</span>
      <button type="button" :aria-label="type === 'month' ? labels?.nextYear ?? '下一年' : labels?.nextMonth ?? '下个月'" :disabled="!nextPage" @click="showPage(nextPage, $event)"><ChevronRightIcon /></button>
    </div>
    <div ref="grid" class="picker-grid" :class="{ months: type === 'month' }">
      <template v-if="type === 'date'"><span v-for="w in week" :key="w" class="weekday" aria-hidden="true">{{ w }}</span></template>
      <button v-for="(cell, i) in cells" :key="cell.value" type="button" :data-value="cell.value" :tabindex="cell.value === preferred ? 0 : -1" @focus="focusedCell = cell.value" :data-initial="cell.value === preferred ? '' : undefined"
        :style="i === 0 && type === 'date' ? { gridColumnStart: offset + 1 } : undefined" :aria-label="cell.value" :aria-pressed="value === cell.value" :disabled="cell.disabled"
        @keydown="navigate($event, i)" @click="emit('choose', cell.value)">{{ cell.label }}</button>
    </div>
  </template>
</template>

<style scoped>
.picker-heading, .picker-footer { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 13px; }
.picker-heading button, .picker-grid button { display: grid; place-items: center; border: 0; padding: 0; border-radius: 6px; font: inherit; color: inherit; background: transparent; }
.picker-heading button { inline-size: 28px; block-size: 28px; } .picker-heading svg { width: 15px; height: 15px; }
.picker-grid { display: grid; grid-template-columns: repeat(7,minmax(0,1fr)); gap: 2px; margin-block-start: 6px; font-variant-numeric: tabular-nums; }
.picker-grid.months { grid-template-columns: repeat(3,minmax(0,1fr)); }
.picker-grid button { min-block-size: 28px; font-size: 12px; }
.weekday { padding-block: 4px; text-align: center; color: var(--zj-ui-muted); font-size: 11px; }
button:not(:disabled):hover { background: var(--zj-row-hover, #30383518); }
button[aria-pressed=true], button[aria-pressed=true]:hover { background: var(--zj-button-primary-surface, #414744); color: var(--zj-button-primary-ink, #f2f4f2); }
button:focus-visible { outline: 2px solid var(--zj-focus); outline-offset: -2px; }
button:disabled { opacity: .45; }
.time-columns { display: grid; grid-template-columns: repeat(auto-fit,minmax(60px,1fr)); gap: 8px; margin-block: 12px; }
.picker-footer { justify-content: end; padding-block-start: 8px; border-top: 1px solid var(--zj-border); }
.fraction, .time-hint { font-size: 12px; } .fraction input { width: 5ch; } .time-hint { color: var(--zj-status-danger-ink); }
@media (forced-colors: active) { button[aria-pressed=true] { border: 2px solid Highlight; } }
</style>
