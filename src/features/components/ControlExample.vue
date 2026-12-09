<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { ArrowRightIcon, ChartColumnIcon, CheckIcon, ListIcon, PlusIcon, RefreshIcon, SearchIcon } from '../../ui/icons'
import { Button, Checkbox, IconButton, Kbd, SegmentedControl, SelectField, Switch, TextField } from '../../ui'
import type { SegmentOption, SelectOption } from '../../ui'
import type { ControlExampleId } from './catalog'

const props = defineProps<{ kind: ControlExampleId }>()
const compactActive = ref(false)
const active = ref(false)
const checked = ref(false)
const smallChecked = ref(false)
const selection = ref('')
const projectName = ref('')
const submitted = ref(false)
const pending = ref(false)
const status = ref('尚未操作')
const period = ref('today')
const darkPeriod = ref('today')
const view = ref('chart')
const periods = [
  { value: 'today', label: '今日' },
  { value: 'week', label: '近 7 天' },
  { value: 'month', label: '近 30 天', disabled: true },
] as const satisfies readonly SegmentOption[]
const views = [
  { value: 'chart', label: '图表', icon: ChartColumnIcon },
  { value: 'list', label: '列表', icon: ListIcon },
] as const satisfies readonly SegmentOption[]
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
      <div class="button-example-row" role="group" aria-label="常规按钮">
        <span class="button-example-label">常规 · 34 px</span>
        <div class="control-actions">
          <Button variant="primary" :loading="pending" @click="previewSave">
            <template #icon><CheckIcon class="zj-icon" aria-hidden="true" /></template>
            保存示例
          </Button>
          <Button @click="status = '已新建示例'"><template #icon><PlusIcon class="zj-icon" aria-hidden="true" /></template>新建</Button>
          <Button variant="outline" outline-style="dashed" @click="status = '已打开示例日志'">
            查看日志<ArrowRightIcon class="zj-icon" aria-hidden="true" />
          </Button>
          <Button variant="ghost" @click="status = '已重置示例'">重置</Button>
          <Button disabled>不可用</Button>
          <IconButton variant="secondary" :icon="SearchIcon" label="搜索示例" @click="status = '已触发搜索示例'" />
        </div>
      </div>
      <div class="button-example-row" role="group" aria-label="紧凑按钮">
        <span class="button-example-label">紧凑 · 28 px</span>
        <div class="control-actions">
          <Button variant="primary" size="sm" @click="status = '已确认示例'">
            <template #icon><CheckIcon class="zj-icon" aria-hidden="true" /></template>确认
          </Button>
          <Button size="sm" @click="status = '已取消示例'">取消</Button>
          <IconButton variant="secondary" size="sm" :icon="RefreshIcon" label="刷新示例" @click="status = '已刷新示例'" />
          <IconButton size="sm" :icon="ListIcon" label="列表选项（不可用）" disabled />
        </div>
      </div>
      <p role="status">{{ status }}</p>
    </template>
    <template v-else-if="props.kind === 'SegmentedControl'">
      <div class="segment-examples">
        <div class="button-example-row">
          <span class="button-example-label">浅色 · 次按钮</span>
          <div class="control-actions">
            <SegmentedControl v-model="period" label="统计范围" :options="periods" />
            <SegmentedControl v-model="view" label="显示模式" :options="views" presentation="icon" />
          </div>
        </div>
        <div class="button-example-row">
          <span class="button-example-label">深色 · 主按钮</span>
          <SegmentedControl v-model="darkPeriod" class="dark-segment-example" label="深色统计范围" :options="periods" variant="dark" />
        </div>
      </div>
      <p role="status">{{ periods.find(({ value }) => value === period)?.label }} · {{ views.find(({ value }) => value === view)?.label }}</p>
    </template>
    <template v-else-if="props.kind === 'Kbd'">
      <div class="control-actions"><Kbd>Esc</Kbd><span>关闭</span></div>
      <div class="control-actions"><Kbd>Ctrl</Kbd><span>+</span><Kbd>K</Kbd><span>搜索</span></div>
      <p>仅展示键位，示例不会执行快捷键。</p>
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
      <Checkbox v-model="smallChecked" size="sm" label="小号 · 包含已完成待办" />
      <p role="status">{{ checked ? '显示全部项目' : '仅显示活跃项目' }}</p>
    </template>
  </div>
</template>

<style scoped>
.control-example { display: grid; justify-items: start; gap: 14px; }
.button-example-row { display: grid; gap: 8px; }
.segment-examples { display: flex; flex-wrap: wrap; gap: 14px 22px; align-items: start; }
.dark-segment-example { justify-self: start; }
.button-example-label { color: var(--zj-ui-muted); font-size: 12px; }
.control-actions { display: flex; flex-wrap: wrap; gap: 9px; align-items: center; }
.control-example :is(.zj-field, .control-form) { inline-size: min(100%, 320px); }
.control-form { display: grid; justify-items: start; gap: 10px; }
.control-example p { margin: 0; color: var(--zj-muted); font-size: 12px; overflow-wrap: anywhere; }
</style>
