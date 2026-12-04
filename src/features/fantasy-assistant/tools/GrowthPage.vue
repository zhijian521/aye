<script setup lang="ts">
import { computed, ref } from 'vue'
import { Button, PageHeading, SelectField, SurfacePanel, TextField } from '../../../ui'
import { calculateGrowth, growthCalculator, growthOptions, growthSource } from './growth'

const selected = ref('role')
const values = ref(['', '', ''])
const calculator = computed(() => growthCalculator(selected.value))
const result = ref<ReturnType<typeof calculateGrowth>>([])
const error = ref('')
const format = new Intl.NumberFormat('zh-CN')
function resetResult() {
  result.value = []
  error.value = ''
}
function calculate() {
  resetResult()
  try { result.value = calculateGrowth(calculator.value, values.value) }
  catch (cause) { error.value = cause instanceof Error ? cause.message : '无法计算。' }
}
</script>

<template>
  <div class="workbench-view mh-tool">
    <PageHeading title="养成计算器" :description="`离线查表 · 网易计算工具 ${growthSource.date} 数值快照；游戏更新后请以游戏内规则为准。`" />
    <SurfacePanel class="mh-tool-panel">
      <form class="mh-tool-stack" @submit.prevent="calculate">
        <SelectField v-model="selected" label="计算项目" :options="growthOptions" @update:model-value="values = ['', '', '']; resetResult()" />
        <div class="mh-tool-fields">
          <TextField v-for="(field, index) in calculator.fields" :key="field.label" v-model="values[index]" :label="field.label"
            :description="`${field.min}–${field.max}${field.optional ? '，可留空' : ''}`" inputmode="numeric" @update:model-value="resetResult" />
        </div>
        <div class="mh-tool-actions"><Button variant="primary" type="submit">计算</Button></div>
        <p v-if="error" role="alert">{{ error }}</p>
      </form>
    </SurfacePanel>
    <SurfacePanel v-if="result.length" class="mh-tool-panel" aria-live="polite">
      <h2>计算结果</h2>
      <dl class="mh-tool-metrics"><div v-for="[label, value] in result" :key="label"><dt>{{ label }}</dt><dd>{{ typeof value === 'number' ? format.format(value) : value }}</dd></div></dl>
    </SurfacePanel>
  </div>
</template>
<style src="./tools.css" scoped></style>
