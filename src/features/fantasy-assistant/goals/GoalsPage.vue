<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'

import { characterMetricGroups } from '../../../contracts/characters'
import type { CharacterProfile, CharacterStore } from '../../../contracts/characters'
import type { ComboGoalItem, GoalDraft, GoalMetric, GoalRecord, GoalStore } from '../../../contracts/goals'
import { Button, Checkbox, Dialog, PageHeading, SelectField, SurfacePanel, TextField } from '../../../ui'
import GoalProgress from './GoalProgress.vue'
import { characterProgress, comboProgress, formatHundredths, parseHundredths } from './progress'

const props = defineProps<{ title: string; store?: GoalStore; characterStore?: CharacterStore }>()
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
const comboItems = ref<{ characterId: string; metricKey: string; target: string }[]>([])
const historyTarget = shallowRef<GoalRecord>()
const historyOpen = ref(false)
const historyId = computed(() => historyTarget.value?.draft.id)
const currentHistory = computed(() => records.value.find(({ draft }) => draft.id === historyId.value))
const status = ref('all')
const statuses = [{ value: 'all', label: '全部目标' }, { value: 'active', label: '进行中' }, { value: 'done', label: '已达标' }]
const adjustment = ref({ delta: '', note: '' })
const modes = [{ value: 'manual', label: '手工累计' }, { value: 'level', label: '角色等级' }, { value: 'metric', label: '角色养成数值' }, { value: 'combo', label: '组合目标' }]
const states = { inactive: '不参与此目标', unknown: '待补录', met: '已达标', pending: '未达标' }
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
  const { draft, progressHundredths } = record
  const rule = draft.kind === 'character' ? characterProgress(draft, characters.value) : undefined
  const combo = draft.kind === 'combo' ? comboProgress(draft, characters.value) : undefined
  const completed = draft.kind === 'manual' ? progressHundredths >= draft.targetHundredths : !!(rule ?? combo)?.completed
  const percent = draft.kind === 'manual' ? Math.max(0, Math.min(completed ? 100 : 99, Math.round(progressHundredths / draft.targetHundredths * 100)))
    : (rule ?? combo)?.percent ?? 0
  return { record, completed, rule, combo, percent }
}).filter(({ completed }) => status.value === 'all' || (status.value === 'done' ? completed : !completed)))
const rosterOptions = computed(() => activeCharacters.value.map(({ draft }) => ({ value: draft.id, label: draft.name })))
const comboMetricOptions = computed(() => new Map(activeCharacters.value.map(({ draft }) => [draft.id, [
  { value: ':level', metric: null, label: '等级' }, ...draft.metrics.map(({ name, group }) => ({
    value: `${group}:${name}`, metric: { name, group } satisfies GoalMetric,
    label: `${characterMetricGroups.find(row => row.value === group)?.label} · ${name}`,
  })),
]])))

function addComboItem() {
  comboItems.value.push({ characterId: rosterOptions.value[0]?.value ?? '', metricKey: ':level', target: '' })
}

function targetNumber(raw: string, metric: GoalMetric | null) {
  return /^[1-9][0-9]{0,8}$/.test(raw.trim()) && (metric || Number(raw) <= 200) ? Number(raw) : undefined
}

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
  comboItems.value = []
  addComboItem()
  addComboItem()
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
  } else if (kind === 'combo') {
    const items: ComboGoalItem[] = []
    const keys = new Set<string>()
    for (const row of comboItems.value) {
      const metric = comboMetricOptions.value.get(row.characterId)?.find(option => option.value === row.metricKey)?.metric
      const value = metric === undefined ? undefined : targetNumber(row.target, metric)
      const key = JSON.stringify([row.characterId, row.metricKey])
      if (metric === undefined || value === undefined || keys.has(key)) {
        error.value = '请为每一项选择角色、不同的养成项目及有效目标值。'
        return
      }
      keys.add(key)
      items.push({ characterId: row.characterId, metric, target: value })
    }
    if (items.length < 2) { error.value = '组合目标至少需要两项。'; return }
    draft = { ...identity, kind: 'combo', memberIds: [...new Set(items.map(row => row.characterId))], items }
  } else {
    const metric = kind === 'metric' ? metricOptions.value.find(({ value }) => value === metricKey)?.metric : null
    const value = metric === undefined ? undefined : targetNumber(target, metric)
    if (!members.length || metric === undefined || value === undefined) {
      error.value = '请选择参与角色及有效项目，并填写范围内的正整数目标。'
      return
    }
    draft = { ...identity, kind: 'character', metric, target: value }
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
  <div class="goals-page">
    <PageHeading :title="title">
      <template v-if="store && characterStore" #actions>
        <Button variant="primary" :disabled="loading || !!loadError" @click="openCreate">新建目标</Button>
      </template>
    </PageHeading>
    <SurfacePanel v-if="!store || !characterStore" as="section" variant="quiet" class="goal-panel">请在 Aye 桌面应用中管理养成目标。</SurfacePanel>
    <template v-else>
      <div class="goal-actions">
        <SelectField v-model="status" label="目标状态" :options="statuses" />
        <Button :loading="loading" @click="refresh">重新读取</Button>
      </div>
      <p v-if="loadError" role="alert">{{ loadError }}</p>
      <p v-if="info" role="status">{{ info }}</p>
      <p v-if="!loading && !loadError && !entries.length">没有符合当前筛选的目标。</p>
      <div class="goal-list">
        <SurfacePanel v-for="{ record, completed, rule, combo, percent } in entries" :key="record.draft.id" as="article" variant="glass" class="goal-panel">
          <header class="goal-header">
            <div><h2>{{ record.draft.name }}</h2><small>{{ completed ? '已达标' : '进行中' }}</small></div>
            <div class="goal-actions">
              <Button v-if="record.draft.kind === 'manual'" size="sm" variant="ghost" aria-haspopup="dialog" @click="historyTarget = record; historyOpen = true">进度流水（{{ record.adjustments.length }}）</Button>
              <Button v-if="record.draft.kind === 'manual'" size="sm" :disabled="loading || !!loadError" @click="openAdjustment(record)">记增减</Button>
              <Button size="sm" variant="ghost" :disabled="loading || !!loadError" @click="openRemoval(record)">删除目标</Button>
            </div>
          </header>
          <div class="goal-progress-layout">
            <GoalProgress shape="ring" glass :percent="percent" :label="`${record.draft.name}总体进度`" />
            <div v-if="record.draft.kind === 'manual'" class="goal-progress-detail">
              <p>手工累计：{{ formatHundredths(record.progressHundredths) }} / {{ formatHundredths(record.draft.targetHundredths) }} {{ record.draft.unit }}</p>
              <p v-if="record.draft.memberIds.length">关联：{{ record.draft.memberIds.map((id) => characters.find(({ draft }) => draft.id === id)?.draft.name ?? '不可用角色').join('、') }}</p>
            </div>
            <div v-else-if="record.draft.kind === 'character' && rule" class="goal-progress-detail">
              <p>{{ record.draft.metric?.name ?? '等级' }} ≥ {{ record.draft.target }} · {{ rule.met }}/{{ rule.applicable }} 名适用角色达标</p>
              <ul class="goal-rows goal-member-list">
                <li v-for="row in rule.rows" :key="row.id">
                  <span>{{ row.name }}</span>
                  <GoalProgress :label="`${row.name}的进度`" :percent="row.percent" :value-text="row.value === null ? states[row.state] : `${row.value} / ${row.target}`" />
                  <span>{{ row.value === null ? states[row.state] : `${row.value} / ${row.target}` }}</span>
                </li>
              </ul>
            </div>
            <div v-else-if="combo" class="goal-progress-detail">
              <p>组合目标 · {{ combo.met }}/{{ combo.applicable }} 项达标</p>
              <details v-for="group in combo.groups" :key="group.id" class="goal-combo-group">
                <summary>{{ group.name }} · {{ group.rows.filter(row => row.state === 'met').length }}/{{ group.rows.length }} 项</summary>
                <ul class="goal-rows goal-member-list">
                  <li v-for="(row, index) in group.rows" :key="index">
                    <span>{{ row.metric?.name ?? '等级' }}</span>
                    <GoalProgress :label="`${group.name}的${row.metric?.name ?? '等级'}进度`" :percent="row.percent" :value-text="row.value === null ? states[row.state] : `${row.value} / ${row.target}`" />
                    <span>{{ row.value === null ? states[row.state] : `${row.value} / ${row.target}` }}</span>
                  </li>
                </ul>
              </details>
            </div>
          </div>
        </SurfacePanel>
      </div>
      <Dialog v-model:open="creating" title="新建目标" size="lg" :dismissible="!working">
        <form class="goal-form" @submit.prevent="create">
          <fieldset :disabled="working">
            <TextField v-model="form.name" label="目标名称" maxlength="60" autofocus required />
            <SelectField v-model="form.kind" label="进度来源" :options="modes" />
            <TextField v-if="form.kind === 'manual'" v-model="form.unit" label="单位" maxlength="60" required />
            <div v-if="form.kind === 'combo'" class="goal-form" role="group" aria-label="组合项目">
              <p v-if="!rosterOptions.length">请先添加角色档案。</p>
              <div v-for="(item, index) in comboItems" :key="index" class="goal-combo-editor">
                <SelectField v-model="item.characterId" :label="`角色 ${index + 1}`" :options="rosterOptions" required @update:model-value="item.metricKey = ':level'" />
                <SelectField v-model="item.metricKey" :label="`养成项目 ${index + 1}`" :options="comboMetricOptions.get(item.characterId) ?? []" required />
                <TextField v-model="item.target" :label="`目标值 ${index + 1}`" inputmode="numeric" maxlength="9" required />
                <Button :disabled="comboItems.length <= 2" :aria-label="`移除组合项目 ${index + 1}`" @click="comboItems.splice(index, 1)">移除</Button>
              </div>
              <Button :disabled="!rosterOptions.length || comboItems.length >= 150" @click="addComboItem">添加组合项目</Button>
            </div>
            <div v-else class="goal-form" role="group" aria-label="关联角色">
              <p>{{ form.kind === 'manual' ? '关联角色（可选，共用累计进度）' : '参与角色（各自达标，后续新角色不自动加入）' }}</p>
              <p v-if="!activeCharacters.length">暂无使用中的角色。</p>
              <Checkbox v-for="{ draft } in activeCharacters" :key="draft.id" :model-value="form.members.includes(draft.id)"
                :label="draft.server ? `${draft.name} · ${draft.server}` : draft.name" @update:model-value="toggleMember(draft.id, $event)" />
            </div>
            <SelectField v-if="form.kind === 'metric'" v-model="form.metricKey" label="养成项目" :options="metricOptions" placeholder="从参与角色已录项目中选择" required />
            <TextField v-if="form.kind !== 'combo'" v-model="form.target" label="目标值" :inputmode="form.kind === 'manual' ? 'decimal' : 'numeric'" maxlength="13" required />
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
      <Dialog v-model:open="historyOpen" title="目标进度历史" :description="currentHistory?.draft.name">
        <p v-if="!currentHistory?.adjustments.length">暂无进度流水。</p>
        <ul v-else class="goal-rows">
          <li v-for="(row, index) in currentHistory.adjustments" :key="row.id">
            <span>{{ row.deltaHundredths > 0 ? '+' : '' }}{{ formatHundredths(row.deltaHundredths) }}{{ row.note ? ` · ${row.note}` : '' }}</span>
            <Button size="sm" variant="ghost" :disabled="loading || !!loadError" :aria-label="`删除第 ${index + 1} 条记录`" @click="openRemoval(currentHistory, row.id)">删除</Button>
          </li>
        </ul>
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
.goal-list { grid-template-columns: repeat(auto-fit, minmax(min(100%, 360px), 1fr)); align-items: start; }
.goal-panel { padding: 16px; overflow-wrap: anywhere; }
.goal-panel :is(h2, p), .goal-form p { margin: 0; }
.goal-panel h2 { font-size: 18px; font-weight: 400; }
.goal-form fieldset { border: 0; margin: 0; padding: 0; min-inline-size: 0; }
.goal-header, .goal-rows li { display: flex; align-items: baseline; flex-wrap: wrap; justify-content: space-between; gap: 8px; }
.goal-actions { display: flex; align-items: end; flex-wrap: wrap; gap: 8px; }
.goal-progress-layout { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 12px; }
.goal-progress-detail { display: grid; gap: 6px; min-inline-size: 0; }
.goal-member-list { margin: 0; }
.goal-member-list li { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(35px, 1fr) auto; align-items: center; gap: 6px; padding: 4px 6px; border-radius: 6px; background: #33483b14; font-size: 12px; }
.goal-member-list li > span:last-child { text-align: end; font-variant-numeric: tabular-nums; }
.goal-combo-group { padding: 4px 6px; border: 1px solid var(--zj-border); border-radius: 6px; }
.goal-combo-group summary { font-size: 13px; cursor: pointer; }
.goal-combo-group .goal-member-list { margin-block-start: 5px; }
.goal-combo-editor { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 110px), 1fr)); gap: 8px; align-items: end; }
.goal-header small { color: var(--zj-muted); }
.goal-rows { display: grid; gap: 6px; padding-inline-start: 0; list-style: none; }
</style>
