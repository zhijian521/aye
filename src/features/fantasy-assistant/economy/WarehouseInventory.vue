<script setup lang="ts">
import { computed, ref } from 'vue'

import type { AccountEntry, StockItem } from '../../../contracts/economy'
import { Button, SurfacePanel, TextField } from '../../../ui'
import { numberFormat } from '../earnings/earnings-ledger'

const props = defineProps<{ items: readonly StockItem[] }>()
const emit = defineEmits<{ trade: [row: StockItem, direction: AccountEntry['direction']]; adjust: [row: StockItem] }>()
const query = ref('')
const groups = computed(() => {
  const sections = new Map<string, StockItem[]>()
  const term = query.value.trim().toLocaleLowerCase()
  for (const row of props.items) {
    if (!`${row.name} ${row.category}`.toLocaleLowerCase().includes(term)) continue
    const items = sections.get(row.category) ?? []
    items.push(row)
    sections.set(row.category, items)
  }
  return sections
})
</script>

<template>
  <section class="warehouse-inventory" aria-label="仓库库存">
    <TextField v-model="query" label="筛选名称或分类" />
    <p v-if="!groups.size">没有符合条件的库存物品。</p>
    <section v-for="[category, rows] in groups" :key="category" class="warehouse-group" :aria-label="category">
      <h3>{{ category }} <small>{{ rows.length }} 种</small></h3>
      <div class="warehouse-cards">
        <SurfacePanel v-for="row in rows" :key="row.id" as="article" variant="quiet" class="warehouse-card">
          <div><h4>{{ row.name }}</h4><small>库存 {{ numberFormat.format(row.quantity) }} 件</small></div>
          <div class="warehouse-actions">
            <Button size="sm" @click="emit('trade', row, 'expense')">登记买入</Button>
            <Button size="sm" :disabled="!row.quantity" @click="emit('trade', row, 'income')">登记卖出</Button>
            <Button size="sm" variant="ghost" @click="emit('adjust', row)">调整库存</Button>
          </div>
        </SurfacePanel>
      </div>
    </section>
  </section>
</template>

<style scoped>
.warehouse-inventory, .warehouse-group, .warehouse-card { display: grid; gap: 10px; overflow-wrap: anywhere; }
.warehouse-inventory > :deep(.zj-field) { max-inline-size: 19rem; }
.warehouse-group h3, .warehouse-card h4 { margin: 0; font-size: var(--zj-text-section, 15px); }
.warehouse-card small, .warehouse-group small { color: var(--zj-muted); font-size: var(--zj-text-caption, 12px); }
.warehouse-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 220px), 1fr)); gap: 8px; }
.warehouse-actions { display: flex; flex-wrap: wrap; gap: 6px; }
</style>
