<script setup lang="ts">
import { ChevronLeftIcon, ChevronRightIcon } from './icons'
import { computed } from 'vue'

import Button from './Button.vue'
import IconButton from './IconButton.vue'
import { vTooltip } from './tooltip'

const props = withDefaults(defineProps<{
  label: string
  pageCount?: number
  hasNextPage?: boolean
  disabled?: boolean
  size?: 'md' | 'sm'
}>(), { size: 'md' })
const page = defineModel<number>({ required: true })
const visibleLimit = 7

const knownTotal = computed(() => props.pageCount === undefined ? undefined : Math.max(1, props.pageCount))
const last = computed(() => knownTotal.value ?? (page.value + (props.hasNextPage ? 1 : 0)))
const current = computed(() => Math.min(last.value, Math.max(1, page.value)))
const previousDisabled = computed(() => props.disabled || current.value === 1)
const nextDisabled = computed(() => props.disabled || current.value === last.value)

function range(from: number, through: number) {
  return Array.from({ length: through - from + 1 }, (_, index) => from + index)
}

const pages = computed(() => {
  const end = last.value
  const selected = current.value
  if (end <= visibleLimit) return range(1, end)
  if (selected <= 4) return [...range(1, 5), 'later', end]
  if (selected >= end - 3) return [1, 'earlier', ...range(end - 4, end)]
  return [1, 'earlier', selected - 1, selected, selected + 1, 'later', end]
})

function goTo(target: number) {
  if (props.disabled || target < 1 || target > last.value || target === page.value) return
  page.value = target
}
</script>

<template>
  <nav class="zj-pagination" :aria-label="label">
    <div class="page-strip" :class="`page-strip-${size}`">
      <IconButton v-tooltip="'上一页'" class="page-arrow" label="上一页" :icon="ChevronLeftIcon" :size="size" variant="secondary"
        :aria-disabled="previousDisabled || undefined" :tabindex="previousDisabled ? -1 : undefined" @click="goTo(current - 1)" />
      <template v-for="item in pages" :key="item">
        <Button v-if="typeof item === 'number'" class="page-number" :aria-label="`第 ${item} 页`" :size="size"
          :variant="item === current ? 'primary' : 'secondary'" :aria-current="item === current ? 'page' : undefined"
          :aria-disabled="disabled || undefined" :tabindex="disabled ? -1 : undefined" @click="goTo(item)">{{ item }}</Button>
        <span v-else class="page-gap" aria-hidden="true">…</span>
      </template>
      <IconButton v-tooltip="'下一页'" class="page-arrow" label="下一页" :icon="ChevronRightIcon" :size="size" variant="secondary"
        :aria-disabled="nextDisabled || undefined" :tabindex="nextDisabled ? -1 : undefined" @click="goTo(current + 1)" />
    </div>
    <span class="page-status" role="status">第 {{ current }} 页<template v-if="knownTotal !== undefined"> / 共 {{ knownTotal }} 页</template></span>
  </nav>
</template>

<style scoped>
.zj-pagination {
  position: relative;
  container-type: inline-size;
  min-inline-size: 0;
}
.page-strip {
  --_page-size: var(--zj-control-height, 34px);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: var(--zj-pagination-align, start);
  gap: 6px;
}
.page-strip-sm { --_page-size: var(--zj-control-height-sm, 28px); }
.page-strip .page-number {
  min-inline-size: var(--_page-size);
  padding-inline: 6px;
  font-variant-numeric: tabular-nums;
  overflow-wrap: normal;
}
@container (width < 290px) {
  .page-strip { --zj-control-height: 26px; --zj-control-height-sm: 26px; gap: 4px; }
  .page-strip .page-number { line-height: 1; }
}
@container (width < 210px) {
  .page-strip { gap: 1px; }
}
.page-strip [aria-disabled]:not([aria-current]) { opacity: .55; cursor: default; }
.page-arrow:dir(rtl) :deep(svg) { scale: -1 1; }
.page-gap {
  min-inline-size: var(--_page-size);
  color: var(--zj-muted, #505755);
  text-align: center;
}
.page-status {
  position: absolute;
  inset-block-start: 0;
  inline-size: 1px;
  block-size: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
@media (forced-colors: active) {
  .page-number[aria-current] { border-color: Highlight; color: HighlightText; background: Highlight; forced-color-adjust: none; }
}
</style>
