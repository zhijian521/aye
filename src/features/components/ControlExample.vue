<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { Check, Plus } from '@lucide/vue'
import { Button, Checkbox, SelectField, Switch, TextField } from '../../ui'
import type { SelectOption } from '../../ui'
import type { ControlExampleId } from './catalog'

const props = defineProps<{ kind: ControlExampleId }>()
const compactActive = ref(false)
const active = ref(false)
const checked = ref(false)
const selection = ref('')
const projectName = ref('')
const submitted = ref(false)
const pending = ref(false)
const status = ref('尚未操作')
const displayOptions = [
  { value: 'comfortable', label: '舒适' },
  { value: 'compact', label: '紧凑' },
  { value: 'custom', label: '自定义（不可用）', disabled: true },
] as const satisfies readonly SelectOption[]
const displayLabel = computed(() => displayOptions.find(({ value }) => value === selection.value)?.label ?? '未选择')
const fieldError = computed(() => submitted.value && !projectName.value.trim() ? '请输入工作区名称。' : undefined)
let timer: ReturnType<typeof setTimeout> | undefined

function previewSave() {
  pending.value = true
  status.value = '正在保存示例…'
  timer = setTimeout(() => {
    pending.value = false
    status.value = '示例已保存'
  }, 750)
}

function validate() {
  submitted.value = true
  status.value = fieldError.value ? '名称未通过校验' : `名称已确认：${projectName.value.trim()}`
}

onUnmounted(() => clearTimeout(timer))
</script>

<template>
  <div class="control-example">
    <template v-if="props.kind === 'Button'">
      <div class="control-actions">
        <Button variant="primary" :loading="pending" @click="previewSave">
          <template #icon><Check class="zj-icon" aria-hidden="true" /></template>
          保存示例
        </Button>
        <Button @click="status = '已新建示例'"><template #icon><Plus class="zj-icon" aria-hidden="true" /></template>新建</Button>
        <Button variant="ghost" size="sm" @click="status = '已重置示例'">重置</Button>
        <Button disabled>不可用</Button>
      </div>
      <p role="status">{{ status }}</p>
    </template>
    <template v-else-if="props.kind === 'Switch'">
      <Switch v-model="active" label="自动刷新" description="开启后自动更新工作区内容。" />
      <Switch :model-value="true" label="随系统启动" disabled />
      <div class="control-actions"><span aria-hidden="true">紧凑开关</span><Switch v-model="compactActive" label="紧凑开关" hide-label /></div>
      <p role="status">自动刷新：{{ active ? '已开启' : '已关闭' }}</p>
    </template>
    <template v-else-if="props.kind === 'SelectField'">
      <SelectField v-model="selection" label="显示密度" :options="displayOptions" placeholder="请选择"
        description="展开后试试方向键选择，也可以用 Esc 关闭。" />
      <p role="status">当前选项：{{ displayLabel }}</p>
    </template>
    <template v-else-if="props.kind === 'TextField'">
      <form class="control-form" @submit.prevent="validate">
        <TextField v-model="projectName" name="workspace" label="工作区名称" autocomplete="off" maxlength="30"
          placeholder="例如：个人工作台" description="最多输入 30 个字符。" :error="fieldError" />
        <Button variant="primary" type="submit" size="sm">验证名称</Button>
      </form>
      <p role="status">{{ status }}</p>
    </template>
    <template v-else>
      <Checkbox v-model="checked" label="包含已归档项目" />
      <Checkbox :model-value="true" label="包含当前工作区" disabled />
      <p role="status">{{ checked ? '显示全部项目' : '仅显示活跃项目' }}</p>
    </template>
  </div>
</template>

<style scoped>
.control-example { display: grid; justify-items: start; gap: 14px; }
.control-actions { display: flex; flex-wrap: wrap; gap: 9px; align-items: center; }
.control-example :is(.zj-field, .control-form) { inline-size: min(100%, 320px); }
.control-form { display: grid; justify-items: start; gap: 10px; }
.control-example p { margin: 0; color: var(--zj-muted); font-size: 12px; overflow-wrap: anywhere; }
</style>
