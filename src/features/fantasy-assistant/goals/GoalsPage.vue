<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'

import { characterMetricGroups } from '../../../contracts/characters'
import type { CharacterProfile, CharacterStore } from '../../../contracts/characters'
import type { GoalDraft, GoalRecord, GoalStore } from '../../../contracts/goals'
import { Button, Checkbox, Dialog, PageHeading, SelectField, SurfacePanel, TextField } from '../../../ui'
import { characterProgress, formatHundredths, parseHundredths } from './progress'

const props = defineProps<{ store?: GoalStore; characterStore?: CharacterStore }>()
const records = shallowRef<GoalRecord[]>([])
const characters = shallowRef<CharacterProfile[]>([])
const loading = ref(false)
const working = ref(false)
const loadError = ref('')
const error = ref('')
const info = ref('')
const creating = ref(false)
const adjustmentOpen = ref(false)
const removing = ref(false)
const targetRecord = shallowRef<GoalRecord>()
const removingAdjustmentId = ref('')
const form = ref({ name: '', kind: 'manual', unit: '', target: '', metricKey: '', members: [] as string[] })
const adjustment = ref({ delta: '', note: '' })
const modes = [{ value: 'manual', label: '手工累计' }, { value: 'level', label: '角色等级' }, { value: 'metric', label: '角色养成数值' }]
const states = { inactive: '已归档／不可用', unknown: '待补录', met: '已达标', pending: '未达标' }
let actionId = ''

const activeCharacters = computed(() => characters.value.filter(({ draft }) => !draft.archived))
const metricOptions = computed(() => {
  const metrics = new Map<string, NonNullable<Extract<GoalDraft, { kind: 'character' }>['metric']>>()
  for (const { draft } of activeCharacters.value) {
    if (!form.value.members.includes(draft.id)) continue
    for (const { group, name } of draft.metrics) metrics.set(`${group}:${name}`, { group, name })
  }
  return [...metrics].map(([value, metric]) => ({ value, metric, label: `${characterMetricGroups.find(({ value }) => value === metric.group)?.label} · ${metric.name}` }))
})
const entries = computed(() => records.value.map((record) => {
  const rule = record.draft.kind === 'character' ? characterProgress(record.draft, characters.value) : undefined
  const completed = record.draft.kind === 'manual' ? record.progressHundredths >= record.draft.targetHundredths : rule?.completed
  return { record, completed, rule }
}))

async function refresh() {
  if (!props.store || !props.characterStore) return
  loading.value = true
  loadError.value = ''
  try {
    const [saved, profiles] = await Promise.all([props.store.list(), props.characterStore.list()])
    records.value = saved
    characters.value = profiles
  } catch {
    loadError.value = '无法读取目标或角色档案，请重试。'
  } finally {
    loading.value = false
  }
}

function toggleMember(id: string, selected: boolean) {
  form.value.members = selected ? [...form.value.members, id] : form.value.members.filter((member) => member !== id)
  if (!metricOptions.value.some(({ value }) => value === form.value.metricKey)) form.value.metricKey = ''
}

function prepare() {
  error.value = ''
  info.value = ''
  actionId = crypto.randomUUID()
}

function openCreate() {
  prepare()
  form.value = { name: '', kind: 'manual', unit: '', target: '', metricKey: '', members: [] }
  creating.value = true
}

function openAdjustment(record: GoalRecord) {
  prepare()
  targetRecord.value = record
  adjustment.value = { delta: '', note: '' }
  adjustmentOpen.value = true
}

function openRemoval(record: GoalRecord, adjustmentId = '') {
  prepare()
  targetRecord.value = record
  removingAdjustmentId.value = adjustmentId
  removing.value = true
}

function replace(record: GoalRecord) {
  const exists = records.value.some(({ draft }) => draft.id === record.draft.id)
  records.value = exists ? records.value.map((value) => value.draft.id === record.draft.id ? record : value) : [record, ...records.value]
}

async function write(action: (store: GoalStore) => Promise<void>) {
  if (!props.store || working.value) return
  error.value = ''
  working.value = true
  try {
    await action(props.store)
  } catch (cause) {
    error.value = cause === 'limit-reached' ? '已达到本机目标或进度记录上限。'
      : cause === 'invalid-input' ? '目标或关联角色已变更，请关闭后重新读取。'
        : cause === 'revision-conflict' ? '原请求已保存不同内容，请关闭后重新读取。' : '操作尚未确认，保持当前内容可重试。'
  } finally {
    working.value = false
  }
}

function create() {
  const { name, kind, unit, target, metricKey, members } = form.value
  const identity = { id: actionId, name: name.trim(), memberIds: members.slice() }
  if (!identity.name) { error.value = '请填写目标名称。'; return }
  let draft: GoalDraft
  if (kind === 'manual') {
    const value = parseHundredths(target)
    if (value === null || value < 0 || !unit.trim()) { error.value = '请填写单位和大于零、最多两位小数的目标值。'; return }
    draft = { ...identity, kind: 'manual', unit: unit.trim(), targetHundredths: value }
  } else {
    const metric = kind === 'metric' ? metricOptions.value.find(({ value }) => value === metricKey)?.metric : null
    if (!members.length || metric === undefined || !/^[1-9][0-9]{0,8}$/.test(target.trim()) || (metric === null && Number(target) > 200)) {
      error.value = '请选择参与角色及有效项目，并填写范围内的正整数目标。'
      return
    }
    draft = { ...identity, kind: 'character', metric, target: Number(target) }
  }
  void write(async (store) => {
    replace(await store.create(draft))
    creating.value = false
    info.value = '目标已创建。'
  })
}

function recordAdjustment() {
  const record = targetRecord.value
  const deltaHundredths = parseHundredths(adjustment.value.delta)
  if (!record || deltaHundredths === null) { error.value = '请输入非零增减量，最多两位小数。'; return }
  const request = { id: actionId, deltaHundredths, note: adjustment.value.note.trim() }
  void write(async (store) => {
    replace(await store.adjust(record.draft.id, request))
    adjustmentOpen.value = false
    info.value = '进度已保存。'
  })
}

function remove() {
  const record = targetRecord.value
  if (!record) return
  void write(async (store) => {
    const id = record.draft.id
    if (removingAdjustmentId.value) replace(await store.removeAdjustment(id, removingAdjustmentId.value))
    else {
      await store.remove(id)
      records.value = records.value.filter(({ draft }) => draft.id !== id)
    }
    removing.value = false
    info.value = '删除已确认。'
  })
}

onMounted(refresh)
</script>

<template>
  <div class="workbench-view goals-page">
    <PageHeading title="目标" description="跟踪多个角色的档案进度，或按增减流水累计手工目标。目标不修改角色档案或账本。" />
    <SurfacePanel v-if="!store || !characterStore" as="section" variant="quiet" class="goal-panel">请在 Aye 桌面应用中管理目标。</SurfacePanel>
    <template v-else>
      <div class="goal-actions">
        <Button variant="primary" :disabled="loading || !!loadError" @click="openCreate">新建目标</Button>
        <Button :loading="loading" @click="refresh">重新读取</Button>
      </div>
      <p v-if="loadError" role="alert">{{ loadError }}</p>
      <p v-if="info" role="status">{{ info }}</p>
      <p v-if="!loading && !loadError && !entries.length">暂无目标。</p>
      <div class="goal-list">
        <SurfacePanel v-for="{ record, completed, rule } in entries" :key="record.draft.id" as="article" variant="quiet" class="goal-panel">
          <header class="goal-header"><h2>{{ record.draft.name }}</h2><span>{{ completed ? '已达标' : '进行中' }}</span></header>
          <template v-if="record.draft.kind === 'manual'">
            <p>手工累计：{{ formatHundredths(record.progressHundredths) }} / {{ formatHundredths(record.draft.targetHundredths) }} {{ record.draft.unit }}</p>
            <p v-if="record.draft.memberIds.length">关联：{{ record.draft.memberIds.map((id) => characters.find(({ draft }) => draft.id === id)?.draft.name ?? '不可用角色').join('、') }}</p>
            <details v-if="record.adjustments.length">
              <summary>进度流水（{{ record.adjustments.length }}）</summary>
              <ul class="goal-rows">
                <li v-for="(row, index) in record.adjustments" :key="row.id">
                  <span>{{ row.deltaHundredths > 0 ? '+' : '' }}{{ formatHundredths(row.deltaHundredths) }}{{ row.note ? ` · ${row.note}` : '' }}</span>
                  <Button :disabled="loading || !!loadError" :aria-label="`删除第 ${index + 1} 条记录`" @click="openRemoval(record, row.id)">删除</Button>
                </li>
              </ul>
            </details>
          </template>
          <template v-else-if="rule">
            <p>{{ record.draft.metric?.name ?? '等级' }} ≥ {{ record.draft.target }} · {{ rule.met }}/{{ rule.applicable }} 名适用角色达标</p>
            <ul class="goal-rows"><li v-for="row in rule.rows" :key="row.id"><span>{{ row.name }}</span><span>{{ row.value === null ? '' : `${row.value} · ` }}{{ states[row.state] }}</span></li></ul>
          </template>
          <div class="goal-actions">
            <Button v-if="record.draft.kind === 'manual'" :disabled="loading || !!loadError" @click="openAdjustment(record)">记增减</Button>
            <Button :disabled="loading || !!loadError" @click="openRemoval(record)">删除目标</Button>
          </div>
        </SurfacePanel>
      </div>
      <Dialog v-model:open="creating" title="新建目标" size="lg" :dismissible="!working">
        <form class="goal-form" @submit.prevent="create">
          <fieldset :disabled="working">
            <TextField v-model="form.name" label="目标名称" maxlength="60" autofocus required />
            <SelectField v-model="form.kind" label="进度来源" :options="modes" />
            <TextField v-if="form.kind === 'manual'" v-model="form.unit" label="单位" maxlength="60" required />
            <div class="goal-form" role="group" aria-label="关联角色">
              <p>{{ form.kind === 'manual' ? '关联角色（可选，共用累计进度）' : '参与角色（各自达标，后续新角色不自动加入）' }}</p>
              <p v-if="!activeCharacters.length">暂无使用中的角色。</p>
              <Checkbox v-for="{ draft } in activeCharacters" :key="draft.id" :model-value="form.members.includes(draft.id)"
                :label="draft.server ? `${draft.name} · ${draft.server}` : draft.name" @update:model-value="toggleMember(draft.id, $event)" />
            </div>
            <SelectField v-if="form.kind === 'metric'" v-model="form.metricKey" label="养成项目" :options="metricOptions" placeholder="从参与角色已录项目中选择" required />
            <TextField v-model="form.target" label="目标值" :inputmode="form.kind === 'manual' ? 'decimal' : 'numeric'" maxlength="13" required />
          </fieldset>
          <p v-if="error" role="alert">{{ error }}</p>
          <div class="goal-actions"><Button type="submit" variant="primary" :loading="working">保存目标</Button></div>
        </form>
      </Dialog>
      <Dialog v-model:open="adjustmentOpen" title="记目标增减" :description="targetRecord?.draft.name" :dismissible="!working">
        <form class="goal-form" @submit.prevent="recordAdjustment">
          <TextField v-model="adjustment.delta" label="增减量（减少用负数）" inputmode="decimal" maxlength="14" :disabled="working" required autofocus />
          <TextField v-model="adjustment.note" label="备注" maxlength="250" :disabled="working" />
          <p v-if="error" role="alert">{{ error }}</p>
          <div class="goal-actions"><Button type="submit" variant="primary" :loading="working">保存进度</Button></div>
        </form>
      </Dialog>
      <Dialog v-model:open="removing" :title="removingAdjustmentId ? '删除进度记录' : '删除目标'" :dismissible="!working">
        <p>{{ removingAdjustmentId ? '删除所选进度记录后会重算累计值。' : '删除会一并移除该目标的进度流水，不影响角色或收益账本。' }}</p>
        <p v-if="error" role="alert">{{ error }}</p>
        <template #footer>
          <Button :disabled="working" autofocus @click="removing = false">取消</Button>
          <Button variant="primary" :loading="working" @click="remove">确认删除</Button>
        </template>
      </Dialog>
    </template>
  </div>
</template>

<style scoped>
.goals-page, .goal-list, .goal-panel, .goal-form, .goal-form fieldset { display: grid; gap: 12px; }
.goal-list { grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); align-items: start; }
.goal-panel { padding: 16px; overflow-wrap: anywhere; }
.goal-panel :is(h2, p), .goal-form p { margin: 0; }
.goal-panel h2 { font-size: 18px; font-weight: 400; }
.goal-form fieldset { border: 0; margin: 0; padding: 0; min-inline-size: 0; }
.goal-header, .goal-rows li { display: flex; align-items: baseline; flex-wrap: wrap; justify-content: space-between; gap: 8px; }
.goal-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.goal-rows { display: grid; gap: 6px; padding-inline-start: 0; list-style: none; }
</style>
