<script setup lang="ts">
import { computed } from 'vue'

import { t } from '../../../localization'
import { ProgressIndicator } from '../../../ui'
import { goalGap } from './goal-options'
import type { ProgressRow } from './progress'

const props = defineProps<{ row: ProgressRow; name: string; label: string; single?: boolean }>()
const status = computed(() => t(props.row.state === 'inactive' ? `fantasy.goals.${props.row.reason}` : `fantasy.goals.${props.row.state}`))
</script>

<template>
  <div class="member">
    <span>{{ name }}</span>
    <ProgressIndicator :missing-label="status" :label="label" :percent="row.percent" :value-text="row.value === null ? status : `${row.value} / ${row.target}`" />
    <div class="amount">
      <span>{{ row.value ?? '—' }} / {{ row.target }}</span>
      <small v-if="!single && row.value !== null && row.value !== row.target">{{ goalGap(row.value, row.target) }}</small>
    </div>
  </div>
</template>

<style scoped>
.member { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(55px, 1fr) auto; align-items: center; gap: 10px; background: var(--zj-panel-quiet-background); padding: 7px 10px; border-radius: var(--zj-radius); font-size: var(--zj-text-control, 13px); }
.amount { display: grid; text-align: end; gap: 1px; }
.amount small { font-size: var(--zj-text-caption, 12px); color: var(--zj-muted); }
.member + .member { margin-top: 3px; }
</style>
