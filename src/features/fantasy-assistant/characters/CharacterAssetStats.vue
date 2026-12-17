<script setup lang="ts">
import { computed } from 'vue'

import { t } from '../../../localization'
import { petHealth } from './asset-readouts'
import type { AssetFields } from './asset-fields'
import rules from './icon-catalog/character-rules.json' with { type: 'json' }

const props = defineProps<{ details: AssetFields }>()
const groups = computed(() => [
  { title: t('fantasy.roster.attributes'), fields: ['气血', '魔法', '攻击', '防御', '速度', '法伤', '法防'] },
  { title: t('fantasy.metrics.points'), fields: ['体质', '魔力', '力量', '耐力', '敏捷', '潜能'] },
  { title: t('fantasy.assets.quality'), fields: [...rules.pets.qualityFields.map(field => field.label + '资质'), '成长', '寿命', '五行', '忠诚'] },
])

function value(label: string) {
  const text = props.details.value(label)
  return label === '气血' ? petHealth(text) : text
}
</script>

<template>
  <div class="asset-stats">
    <section v-for="group in groups" :key="group.title">
      <h3>{{ group.title }}</h3>
      <div class="stats">
        <label v-for="label in group.fields" :key="label">
          {{ label.replace(/资质$/, '') }}
          <input class="zj-field-control" :aria-label="label" :value="value(label)"
            @input="details.set(label, ($event.target as HTMLInputElement).value)" />
        </label>
      </div>
    </section>
  </div>
</template>

<style scoped>
.asset-stats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px 18px; }
section:last-child { grid-column: 1 / -1; }
section:last-child .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
h3 { font-size: var(--zj-text-caption, 12px); font-weight: 400; margin: 0 0 8px; }
.stats { display: grid; gap: 6px 18px; }
.stats label { display: flex; align-items: center; justify-content: space-between; padding-inline: 7px; border-radius: var(--zj-radius); }
.stats label:is(:hover, :focus-within) { background: var(--zj-menu-hover); }
.stats input.zj-field-control { width: min(58%, 66px); }
</style>
