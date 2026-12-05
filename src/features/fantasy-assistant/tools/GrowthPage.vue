<script setup lang="ts">
import { computed, ref } from 'vue'
import type { CharacterStore } from '../../../contracts/characters'
import { SelectField, SurfacePanel, TextField } from '../../../ui'
import ToolHeading from './ToolHeading.vue'
import { calculateGrowth, growthCalculator, growthOptions } from './growth'

import GrowthPlan from './GrowthPlan.vue'
import ToolSection from './ToolSection.vue'
import ToolSegments from './ToolSegments.vue'

defineProps<{ title: string; back: () => void; characterStore?: CharacterStore }>()
const modes = [['single', '单项计算'], ['budget', '综合计算']] as const
const mode = ref<(typeof modes)[number][0]>('single')
const categories = [
  { value: 'role', label: '人物', items: [
    ['role', '等级经验'], ['role-exp', '经验换算等级'], ['dan', '乾元丹'], ['fruit', '潜能果兑换'],
    ['transfer', '转门派'],
  ] },
  { value: 'skill', label: '技能', items: [['school', '师门技能'], ['life', '辅助技能']] },
  { value: 'training', label: '修炼', items: [['cultivation', '人物修炼'], ['pet-cultivation', '召唤兽修炼']] },
  { value: 'pet', label: '召唤兽', items: [['pet-level', '召唤兽升级']] },
] as const
const subtypeLabels: Readonly<Record<string, string>> = { life: '辅助技能', cultivation: '修炼类型', transfer: '飞升阶段' }
const categoryOptions = categories.map(({ value, label }) => [value, label] as const)
const projectHints: Readonly<Record<string, readonly [string, string]>> = {
  role: ['0 到 175 级', '从当前升到目标'], 'role-exp': ['当前等级 + 手上经验', '逐级扣减后的落点'],
  dan: ['最多 9 颗', '单颗代价累加'], fruit: ['最多 200 颗', '只算新增那几颗'], transfer: ['60 到 175 级', '经验封顶 10 亿'],
  school: ['单项 0 到 180 级', '经验与梦幻币'], life: ['21 项，上限各自不同', '含帮贡消耗'],
  cultivation: ['攻击等四类 25、猎术 20', '帮贡与等级取目标级'], 'pet-cultivation': ['0 到 25 级', '按 100 环估算'],
  'pet-level': ['1 到 180 级', '含月华露用量'],
}
const stages = [{ value: 'nofly', label: '未飞升' }, { value: 'fly', label: '已飞升' }]
const defaults: Readonly<Record<string, string[]>> = { 'role-exp': ['100', '100000'], fruit: ['0', '50'], transfer: ['129', '0', '0'] }
const planOpened = ref(false)
function chooseMode(value: typeof mode.value) {
  mode.value = value
  if (value === 'budget') planOpened.value = true
}
const category = ref<(typeof categories)[number]['value']>('role')
const projects = computed(() => categories.find(({ value }) => value === category.value)!.items)
const project = ref('role')
const projectName = computed(() => projects.value.find(([id]) => id === project.value)?.[1])
const subtypes = computed(() => project.value === 'transfer' ? stages : growthOptions.filter(({ value }) => value.startsWith(`${project.value}-`)))
const subtype = ref('')
const hasSubtype = computed(() => Object.hasOwn(subtypeLabels, project.value))
const selected = computed(() => subtype.value && project.value !== 'transfer' ? subtype.value : project.value)
const calculator = computed(() => growthCalculator(selected.value))
const fields = computed(() => project.value === 'transfer' ? calculator.value.fields.slice(0, subtype.value === 'fly' ? 3 : 2) : calculator.value.fields)
const drafts = ref<Record<string, string[]>>({})
const values = computed(() => drafts.value[selected.value] ?? defaults[selected.value] ?? fields.value.map((field, index) => String(index ? field.max : field.min)))
const format = new Intl.NumberFormat('zh-CN')

function chooseProject(id: string) {
  if (id === project.value) return
  project.value = id
  subtype.value = hasSubtype.value ? subtypes.value[0].value : ''
}

function chooseCategory(value: typeof category.value) {
  if (category.value === value) return
  category.value = value
  chooseProject(projects.value[0][0])
}

function setValue(index: number, value: string) {
  const next = [...values.value]
  next[index] = value
  drafts.value[selected.value] = next
}

const outcome = computed(() => {
  if (fields.value.some(({ optional }, index) => !optional && !values.value[index]?.trim())) return
  try { return { result: calculateGrowth(calculator.value, values.value.slice(0, fields.value.length)) } }
  catch (error) { return { error: error instanceof Error ? error.message : '无法计算。' } }
})
</script>

<template>
  <div class="growth-page">
    <ToolHeading :title="title" :back="back">
      <template #actions><ToolSegments :model-value="mode" label="计算方式" :options="modes" @update:model-value="chooseMode" /></template>
    </ToolHeading>
    <GrowthPlan v-if="planOpened" v-show="mode === 'budget'" :store="characterStore" />
    <template v-if="mode === 'single'">
      <SurfacePanel class="growth-directory" variant="quiet">
        <ToolSegments :model-value="category" label="计算类别" :options="categoryOptions" @update:model-value="chooseCategory" />
        <ToolSegments :model-value="project" label="计算项目" :options="projects" @update:model-value="chooseProject" />
      </SurfacePanel>
      <div class="growth-layout">
        <ToolSection class="growth-card" :title="projectName ?? ''" :hint="projectHints[project][0]">
          <div class="growth-inputs">
            <SelectField v-if="hasSubtype" class="growth-subtype" v-model="subtype" :label="subtypeLabels[project]" :options="subtypes" />
            <TextField v-for="(field, index) in fields" :key="`${selected}:${field.label}`" :model-value="values[index] ?? ''" :label="field.label"
              inputmode="numeric" @update:model-value="setValue(index, $event)" />
          </div>
        </ToolSection>
        <ToolSection title="计算结果" :hint="projectHints[project][1]" class="growth-card growth-results" aria-live="polite">
          <p v-if="outcome?.error" role="alert">{{ outcome.error }}</p>
          <template v-else-if="outcome?.result">
            <dl class="growth-amounts">
              <div v-for="[label, value] in outcome.result.slice(0, 2)" :key="label"><dt>{{ label }}</dt><dd>{{ typeof value === 'number' ? format.format(value) : value }}</dd></div>
            </dl>
            <dl v-if="outcome.result.length > 2" class="growth-readings">
              <template v-for="[label, value] in outcome.result.slice(2)" :key="label">
                <dt>{{ label }}</dt><dd>{{ typeof value === 'number' ? format.format(value) : value }}</dd>
              </template>
            </dl>
          </template>
          <p v-else>填写所需数值后自动更新结果。</p>
        </ToolSection>
      </div>
    </template>
  </div>
</template>

<style scoped>
.growth-page { display: grid; gap: 12px; container: growth / inline-size; }
.growth-directory, .growth-card { display: grid; align-content: start; gap: 8px; --zj-panel-padding: 12px; }
.growth-layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; align-items: stretch; }
.growth-card :is(p, dl, dd) { margin: 0; }
.growth-card [role="alert"] { color: var(--zj-ink); }
.growth-inputs { display: grid; gap: 6px; }
.growth-inputs :deep(.zj-field) { grid-template-columns: minmax(0, 1fr) minmax(64px, 20%); gap: 3px 12px; align-items: center; }
.growth-inputs :deep(.zj-field:has(.growth-subtype)) { grid-template-columns: minmax(0, 1fr) minmax(110px, 38%); }
.growth-card :deep(input.zj-field-control) { min-width: 0; min-block-size: 32px; text-align: center; font-variant-numeric: tabular-nums; }
.growth-amounts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 120px), 1fr)); gap: 8px; }
.growth-amounts > div { display: grid; gap: 3px; padding: 8px 10px; border-radius: var(--mh-tool-radius, var(--zj-radius)); background: var(--mh-tool-highlight, color-mix(in srgb, var(--zj-ink) 7%, transparent)); }
.growth-amounts > div:only-child { background: transparent; padding-inline: 0; }
.growth-amounts > div:only-child dd { font-size: 1.65rem; }
.growth-amounts dt, .growth-readings dt { font-size: 12px; color: var(--zj-muted); }
.growth-amounts dd { font-size: 20px; line-height: 1.25; }
.growth-results dd { font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.growth-readings { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr); gap: 4px 8px; }
.growth-readings dd { text-align: end; }
@container growth (min-width: 600px) {
  .growth-layout { grid-template-columns: minmax(0, 1.1fr) minmax(0, .9fr); }
}
</style>
