<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { t } from '../../../localization'
import { Disclosure } from '../../../ui'
import { detailField, petHealth } from './asset-readouts'
import type { EditableAsset } from './assets'
import { gearSlots } from './game-icons'
import rules from './icon-catalog/character-rules.json' with { type: 'json' }

const props = defineProps<{ row: EditableAsset; pet: boolean }>()
const expanded = ref(false)
watch([() => props.row, () => props.row.slot], () => { expanded.value = false })
const slot = computed(() => gearSlots.find(s => s.id === props.row.slot))
const petAttributes = ['气血', '魔法', '攻击', '防御', '速度', '法伤', '法防']
const petPoints = ['体质', '魔力', '力量', '耐力', '敏捷', '潜能']
const qualities = [...rules.pets.qualityFields.map(field => `${field.label}资质`), '成长', '寿命', '忠诚', '参战等级']

function fieldValue(label: string) {
  const value = detailField(props.row.details, label)
  return props.pet && label === '气血' ? petHealth(value) : value
}

const groups = computed(() => props.pet ? [
  { title: t('fantasy.roster.attributes'), fields: petAttributes },
  { title: t('fantasy.metrics.points'), fields: petPoints },
  { title: t('fantasy.assets.quality'), fields: qualities },
] : [{ title: t('fantasy.assets.base'), fields: slot.value?.base ?? [] }])
const extra = computed(() => {
  const part = slot.value
  if (!part || props.pet) return []
  return [...part.extra.filter(field => !part.base.includes(field)), ...part.conditions.map(field => field.replace(/等级$/, '')), ...part.effects]
})

// 只修改首条匹配行，保留重复属性、原始分隔符和自由备注。
function update(label: string, value: string) {
  const lines = props.row.details ? props.row.details.split('\n') : []
  const index = lines.findIndex(line => line.startsWith(label + '：') || line.startsWith(label + ':'))
  if (index < 0) {
    if (value) lines.push(`${label}：${value}`)
  } else if (!value) lines.splice(index, 1)
  else lines[index] = lines[index].slice(0, label.length + 1) + value
  props.row.details = lines.join('\n')
}
</script>

<template>
  <div v-if="pet || slot" class="asset-stats">
    <section v-for="group in groups" :key="group.title">
      <h3>{{ group.title }}</h3>
      <div class="stats">
        <label v-for="label in group.fields" :key="label">{{ label }}
          <input class="zj-field-control" :value="fieldValue(label)" @input="update(label, ($event.target as HTMLInputElement).value)" />
        </label>
      </div>
    </section>
    <Disclosure v-if="extra.length" v-model:open="expanded" :summary="t('fantasy.assets.addProperty')">
      <div class="stats">
        <label v-for="label in extra" :key="label">{{ label }}
          <input class="zj-field-control" :value="fieldValue(label)" @input="update(label, ($event.target as HTMLInputElement).value)" />
        </label>
      </div>
    </Disclosure>
  </div>
</template>

<style scoped>
.asset-stats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; padding-block-start: 12px; border-top: 1px solid var(--zj-border); }
section:only-of-type, section:last-of-type, .asset-stats > :last-child { grid-column: 1 / -1; }
h3 { font-size: 13px; font-weight: 400; color: var(--zj-muted); margin: 0 0 8px; }
.stats { display: grid; gap: 5px 10px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 140px), 1fr)); }
.stats label { display: flex; align-items: center; gap: 4px; justify-content: space-between; font-size: 12px; border-radius: var(--zj-radius); }
.stats label:is(:hover, :focus-within) { background: var(--zj-panel-quiet-background); }
.stats input { inline-size: 54%; padding: 4px; min-block-size: 30px; text-align: center; color: var(--zj-focus); font-variant-numeric: tabular-nums; }
</style>
