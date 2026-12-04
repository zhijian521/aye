<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'

import { characterMetricGroups } from '../../../contracts/characters'
import type { CharacterAsset, CharacterDraft, CharacterMetric, CharacterProfile, CharacterStore } from '../../../contracts/characters'
import { Button, Checkbox, Dialog, PageHeading, SelectField, SurfacePanel, TextField } from '../../../ui'
import { matchText, parseMatchInput } from '../recognition/match'
import { assetSummary, equipmentSlots, renderProfileCard, standardMetrics } from './profile-card'

const props = defineProps<{ store?: CharacterStore }>()
const profiles = shallowRef<CharacterProfile[]>([])
const selectedId = ref('')
const selected = computed(() => profiles.value.find(({ draft }) => draft.id === selectedId.value))
const loading = ref(false)
const loadError = ref('')
const info = ref('')
const editing = ref(false)
const saving = ref(false)
const saveError = ref('')
const expectedRevision = ref(0)
const historyOpen = ref(false)
const historyLoading = ref(false)
const historyError = ref('')
const history = shallowRef<CharacterProfile[]>([])
const inputText = ref('')
const candidateError = ref('')
const candidate = shallowRef<{ name: string; level: number; source: readonly { id: string; text: string }[] }>()
type EditableAsset = Omit<CharacterAsset, 'level' | 'skills'> & { slot: string; level: number | '' | null; skillsInput: string }
type EditableDraft = Omit<CharacterDraft, 'metrics' | 'equipment' | 'pets'> & {
  metrics: (Omit<CharacterMetric, 'value'> & { value: number | '' })[]
  equipment: EditableAsset[]
  pets: EditableAsset[]
}
const shareOpen = ref(false)
const shareTarget = shallowRef<CharacterProfile>()
const shareServer = ref(false)
const shareBusy = ref(false)
const shareMessage = ref('')
const supportsClipboard = typeof ClipboardItem === 'function' && typeof navigator.clipboard?.write === 'function'
const form = ref<EditableDraft>(newDraft(''))
let historyRequest = 0

const assetGroups = [{ key: 'equipment', label: '装备' }, { key: 'pets', label: '召唤兽' }] as const
const slots = [{ value: '', label: '不指定部位' }, ...equipmentSlots]
const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })

function newDraft(id: string): EditableDraft {
  return { id, name: '', server: '', school: '', level: null, metrics: [], equipment: [], pets: [], archived: false }
}

function editAsset(asset?: CharacterAsset): EditableAsset {
  return { name: asset?.name ?? '', details: asset?.details ?? '', slot: asset?.slot ?? '', level: asset?.level ?? null, skillsInput: asset?.skills?.join('、') ?? '' }
}

function cleanAsset({ name, details, slot, level, skillsInput }: EditableAsset): CharacterAsset {
  const skills = [...new Set(skillsInput.split(/[、，,；;\n]/).map((skill) => skill.trim()).filter(Boolean))]
  return { name: name.trim(), details: details.trim(), slot: slot || undefined,
    level: level === '' ? undefined : level ?? undefined, skills: skills.length ? skills : undefined }
}

function suggest(group: CharacterMetric['group']) {
  return Object.hasOwn(standardMetrics, group) ? standardMetrics[group as keyof typeof standardMetrics] : []
}

function share(profile: CharacterProfile) {
  shareTarget.value = profile
  shareServer.value = false
  shareMessage.value = ''
  shareOpen.value = true
}

async function exportCard(copy: boolean) {
  if (!shareTarget.value || shareBusy.value) return
  const { draft } = shareTarget.value
  shareBusy.value = true
  shareMessage.value = ''
  try {
    const output = renderProfileCard(draft, shareServer.value)
    if (copy) {
      const write = navigator.clipboard.write([new ClipboardItem({ 'image/png': output })])
      await Promise.all([write, output])
      shareMessage.value = '已复制角色长图。'
    } else {
      const url = URL.createObjectURL(await output)
      const link = document.createElement('a')
      link.href = url
      link.download = 'aye-character.png'
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      shareMessage.value = '长图已交给下载，请确认文件已保存。'
    }
  } catch (error) {
    shareMessage.value = error instanceof Error && error.message === 'card-too-long' ? '档案太长，无法生成单张图片。'
      : copy ? '剪贴板未完成写入，可使用下载 PNG。' : '无法生成 PNG，请稍后重试。'
  } finally { shareBusy.value = false }
}

function metricLabel(group: CharacterMetric['group']) {
  return characterMetricGroups.find((item) => item.value === group)?.label ?? group
}

async function load() {
  if (!props.store) return
  loading.value = true
  loadError.value = ''
  try {
    profiles.value = await props.store.list()
    selectedId.value = selected.value?.draft.id ?? profiles.value[0]?.draft.id ?? ''
  } catch {
    loadError.value = '无法读取本机角色，请重试。'
  } finally {
    loading.value = false
  }
}

function openEditor(profile?: CharacterProfile) {
  expectedRevision.value = profile?.revision ?? 0
  if (profile) {
    const draft = profile.draft
    form.value = { ...draft, metrics: draft.metrics.map((row) => ({ ...row })),
      equipment: draft.equipment.map(editAsset), pets: draft.pets.map(editAsset) }
  } else form.value = newDraft(crypto.randomUUID())
  inputText.value = ''
  resetCandidate()
  saveError.value = ''
  info.value = ''
  editing.value = true
}

function resetCandidate() {
  candidate.value = undefined
  candidateError.value = ''
}

function analyzeCandidate() {
  resetCandidate()
  try {
    const report = matchText('character', parseMatchInput(inputText.value))
    if (report.status !== 'matched') {
      candidateError.value = '未匹配到唯一名称和等级，请核对原文或手工填写。'
      return
    }
    const result = report.candidates[0]
    candidate.value = { name: result.fields.find(({ label }) => label === '名称')!.value,
      level: Number(result.fields.find(({ label }) => label === '等级')!.value), source: result.source }
  } catch {
    candidateError.value = '无法读取文字，请核对格式和长度。'
  }
}

function applyCandidate() {
  if (!candidate.value) return
  form.value.name = candidate.value.name
  form.value.level = candidate.value.level
  candidate.value = undefined
}

async function save() {
  if (!props.store || saving.value) return
  saveError.value = ''
  if (form.value.metrics.some(({ value }) => value === '')) {
    saveError.value = '请填写养成项目的当前值；未记录的项目不要填成零。'
    return
  }
  const draft: CharacterDraft = {
    ...form.value,
    name: form.value.name.trim(), server: form.value.server.trim(), school: form.value.school.trim(),
    level: form.value.level === null || String(form.value.level) === '' ? null : Number(form.value.level),
    metrics: form.value.metrics.map(({ group, name, value }) => ({ group, name: name.trim(), value: Number(value) })),
    equipment: form.value.equipment.map(cleanAsset),
    pets: form.value.pets.map(cleanAsset),
  }
  if (!draft.name || draft.metrics.some(({ name, value }) => !name || !Number.isInteger(value))
    || draft.equipment.some(({ name }) => !name) || draft.pets.some(({ name }) => !name)) {
    saveError.value = '请填写角色名称和已添加项目的名称及必填数值。'
    return
  }
  if (draft.pets.some(({ skills }) => (skills?.length ?? 0) > 40 || skills?.some((skill) => [...skill].length > 60))) {
    saveError.value = '单只召唤兽最多记录 40 项技能，单项名称最多 60 个字符。'
    return
  }
  if (new Set(draft.metrics.map(({ group, name }) => `${group}:${name}`)).size !== draft.metrics.length) {
    saveError.value = '同组养成项目不能重名。'
    return
  }
  saving.value = true
  try {
    const saved = await props.store.save(draft, expectedRevision.value)
    profiles.value = [saved, ...profiles.value.filter(({ draft }) => draft.id !== saved.draft.id)]
    selectedId.value = saved.draft.id
    editing.value = false
    info.value = '角色已保存。'
  } catch (error) {
    saveError.value = error === 'revision-conflict' ? '档案已在别处修改。请先保留本次输入，关闭弹窗并重新读取角色。'
      : error === 'invalid-input' ? '档案含无效字段，请检查后重试。'
        : error === 'limit-reached' ? '已达到本机角色档案上限（100 个）。' : '保存尚未确认，草稿仍保留，可重试。'
  } finally {
    saving.value = false
  }
}

async function openHistory(profile: CharacterProfile) {
  if (!props.store) return
  const request = ++historyRequest
  historyOpen.value = true
  historyLoading.value = true
  history.value = []
  historyError.value = ''
  try {
    const versions = await props.store.history(profile.draft.id)
    if (request === historyRequest) history.value = versions
  } catch {
    if (request === historyRequest) historyError.value = '无法读取成长记录，请关闭后重试。'
  } finally {
    if (request === historyRequest) historyLoading.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="workbench-view character-page">
    <PageHeading title="角色" description="独立记录角色档案、养成数值、装备和召唤兽。每次实际修改都会留下一版成长快照。" />
    <SurfacePanel v-if="!store" as="section" variant="quiet" class="character-panel">请在 Aye 桌面应用中管理角色档案。</SurfacePanel>
    <template v-else>
      <div class="character-actions">
        <Button variant="primary" :disabled="loading || !!loadError" @click="openEditor()">添加角色档案</Button>
        <Button :loading="loading" @click="load">重新读取</Button>
      </div>
      <p v-if="loadError" role="alert">{{ loadError }}</p>
      <p v-if="info" role="status">{{ info }}</p>
      <div class="character-layout">
        <SurfacePanel as="section" variant="quiet" class="character-panel" aria-label="角色名册">
          <p v-if="loading && !profiles.length" role="status">正在读取角色…</p>
          <p v-else-if="!profiles.length && !loadError">暂无角色档案。</p>
          <ul v-else class="character-names">
            <li v-for="profile in profiles" :key="profile.draft.id">
              <Button :variant="profile.draft.id === selectedId ? 'primary' : 'secondary'"
                :aria-pressed="profile.draft.id === selectedId" @click="selectedId = profile.draft.id">
                {{ profile.draft.name }}{{ profile.draft.server ? ` · ${profile.draft.server}` : '' }}{{ profile.draft.archived ? ' · 已归档' : '' }}
              </Button>
            </li>
          </ul>
        </SurfacePanel>
        <SurfacePanel v-if="selected" as="section" variant="quiet" class="character-panel" aria-label="当前角色档案">
          <h2>{{ selected.draft.name }}</h2>
          <p>{{ [selected.draft.server, selected.draft.school, selected.draft.level === null ? '等级未录' : `${selected.draft.level} 级`].filter(Boolean).join(' · ') }}</p>
          <div class="character-actions">
            <Button :disabled="loading || !!loadError" @click="openEditor(selected)">编辑档案</Button>
            <Button @click="openHistory(selected)">成长记录</Button>
            <Button @click="share(selected)">分享档案</Button>
          </div>
          <details v-if="selected.draft.metrics.length">
            <summary>养成数值（{{ selected.draft.metrics.length }}）</summary>
            <ul><li v-for="row in selected.draft.metrics" :key="`${row.group}:${row.name}`">{{ metricLabel(row.group) }} · {{ row.name }}：{{ row.value }}</li></ul>
          </details>
          <details v-for="group in assetGroups" :key="group.key">
            <summary>{{ group.label }}（{{ selected.draft[group.key].length }}）</summary>
            <ul><li v-for="(row, index) in selected.draft[group.key]" :key="index"><p>{{ row.name }}{{ assetSummary(row) ? ` · ${assetSummary(row)}` : '' }}</p><p v-if="row.details" class="asset-detail">{{ row.details }}</p></li></ul>
          </details>
        </SurfacePanel>
      </div>

      <Dialog v-model:open="editing" :title="expectedRevision ? '编辑角色档案' : '添加角色档案'" size="lg" :dismissible="!saving">
        <form class="character-form" @submit.prevent="save">
          <div class="character-fields">
            <TextField v-model="form.name" label="角色名称" maxlength="60" required autofocus :disabled="saving" />
            <TextField v-model="form.server" label="服务器" maxlength="60" :disabled="saving" />
            <TextField v-model="form.school" label="门派" maxlength="60" :disabled="saving" />
            <label class="zj-field">
              <span class="zj-field-label">等级（可留空）</span>
              <input v-model.number="form.level" class="zj-field-control" type="number" min="1" max="200" step="1" :disabled="saving" />
            </label>
          </div>
          <details>
            <summary>从 OCR 原文试填</summary>
            <div class="character-form character-details">
              <label class="zj-field">
                <span class="zj-field-label">角色截图识别原文</span>
                <textarea v-model="inputText" class="zj-field-control" rows="3" maxlength="16000" :disabled="saving" @input="resetCandidate" />
              </label>
              <div class="character-actions"><Button :disabled="saving || !inputText.trim()" @click="analyzeCandidate">检查候选</Button></div>
              <p v-if="candidateError" role="status">{{ candidateError }}</p>
              <template v-if="candidate">
                <p role="status">候选：{{ candidate.name }} · {{ candidate.level }} 级</p>
                <ul><li v-for="line in candidate.source" :key="line.id">{{ line.text }}</li></ul>
                <div class="character-actions"><Button :disabled="saving" @click="applyCandidate">使用候选填入表单</Button></div>
              </template>
            </div>
          </details>
          <fieldset :disabled="saving">
            <legend>养成数值</legend>
            <div v-for="(row, index) in form.metrics" :key="index" class="character-fields character-row">
              <SelectField v-model="row.group" :label="`分类 ${index + 1}`" :options="characterMetricGroups" />
              <TextField v-model="row.name" :label="`项目名称 ${index + 1}`" maxlength="60" :list="`mh-metric-${index}`" required />
              <datalist :id="`mh-metric-${index}`"><option v-for="entry in suggest(row.group)" :key="entry" :value="entry" /></datalist>
              <label class="zj-field">
                <span class="zj-field-label">当前值 {{ index + 1 }}</span>
                <input v-model.number="row.value" class="zj-field-control" type="number" min="0" max="999999999" step="1" required />
              </label>
              <Button :aria-label="`移除养成项目 ${index + 1}`" @click="form.metrics.splice(index, 1)">移除</Button>
            </div>
            <Button :disabled="form.metrics.length >= 150" @click="form.metrics.push({ group: 'attributes', name: '', value: '' })">添加养成项目</Button>
          </fieldset>
          <fieldset v-for="group in assetGroups" :key="group.key" :disabled="saving">
            <legend>{{ group.key === 'equipment' ? '装备与灵饰' : group.label }}</legend>
            <div v-for="(row, index) in form[group.key]" :key="index" class="character-fields character-row">
              <TextField v-model="row.name" :label="`${group.label}名称 ${index + 1}`" maxlength="60" required />
              <SelectField v-if="group.key === 'equipment'" v-model="row.slot" :label="`部位 ${index + 1}`" :options="slots" />
              <label class="zj-field"><span class="zj-field-label">{{ group.label }}等级 {{ index + 1 }}</span><input v-model.number="row.level" class="zj-field-control" type="number" step="1" min="0" max="200" /></label>
              <TextField v-if="group.key === 'pets'" v-model="row.skillsInput" :label="`召唤兽技能 ${index + 1}`" description="用顿号或逗号分隔。" maxlength="2500" />
              <label class="zj-field">
                <span class="zj-field-label">{{ group.label }}详情 {{ index + 1 }}</span>
                <textarea v-model="row.details" class="zj-field-control" rows="2" maxlength="1000" />
              </label>
              <Button :aria-label="`移除${group.label} ${index + 1}`" @click="form[group.key].splice(index, 1)">移除</Button>
            </div>
            <Button :disabled="form[group.key].length >= 30" @click="form[group.key].push(editAsset())">添加{{ group.label }}</Button>
          </fieldset>
          <Checkbox v-if="expectedRevision" v-model="form.archived" label="归档此角色（保留档案和成长记录）" :disabled="saving" />
          <p v-if="saveError" role="alert">{{ saveError }}</p>
          <div class="character-actions"><Button variant="primary" type="submit" :loading="saving">保存角色档案</Button></div>
        </form>
      </Dialog>

      <Dialog v-model:open="shareOpen" title="分享角色档案" description="长图仅在本机生成，不包含内部 ID 和备注。发送前请检查图片内容。" :dismissible="!shareBusy">
        <div class="character-form">
          <Checkbox v-model="shareServer" label="在图片中显示服务器" :disabled="shareBusy" />
          <div class="character-actions">
            <Button variant="primary" :disabled="shareBusy" @click="exportCard(false)">下载 PNG</Button>
            <Button v-if="supportsClipboard" :disabled="shareBusy" @click="exportCard(true)">复制图片</Button>
          </div>
          <p v-if="shareMessage" role="status">{{ shareMessage }}</p>
        </div>
      </Dialog>

      <Dialog v-model:open="historyOpen" title="成长记录" description="最近 30 版角色档案；空值不是零。" size="lg">
        <p v-if="historyLoading" role="status">正在读取成长记录…</p>
        <p v-else-if="historyError" role="alert">{{ historyError }}</p>
        <ol v-else class="character-names">
          <li v-for="profile in history" :key="profile.revision">
            <details>
              <summary>第 {{ profile.revision }} 版 · {{ dateFormat.format(new Date(profile.savedAt)) }}</summary>
              <p>{{ [profile.draft.name, profile.draft.server, profile.draft.school, profile.draft.level === null ? '等级未录' : `${profile.draft.level} 级`, profile.draft.archived ? '已归档' : '使用中'].filter(Boolean).join(' · ') }}</p>
              <ul>
                <li v-for="row in profile.draft.metrics" :key="`${row.group}:${row.name}`">{{ metricLabel(row.group) }} · {{ row.name }}：{{ row.value }}</li>
                <template v-for="group in assetGroups" :key="group.key">
                  <li v-for="(row, index) in profile.draft[group.key]" :key="index">{{ group.label }} · {{ row.name }}{{ assetSummary(row) ? ` · ${assetSummary(row)}` : '' }}<p v-if="row.details" class="asset-detail">{{ row.details }}</p></li>
                </template>
              </ul>
            </details>
          </li>
        </ol>
      </Dialog>
    </template>
  </div>
</template>

<style scoped>
.character-page { display: grid; gap: 14px; }
.character-layout { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 250px), 1fr)); gap: 12px; align-items: start; }
.character-panel, .character-form { display: grid; gap: 12px; overflow-wrap: anywhere; }
.character-panel { padding: 16px; }
.character-panel :is(h2, p), .character-form p { margin: 0; }
.character-panel h2 { font-size: 19px; font-weight: 400; }
.character-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.character-names { list-style: none; display: grid; gap: 8px; padding: 0; margin: 0; }
.character-names button { max-inline-size: 100%; white-space: normal; text-align: start; }
.character-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr)); gap: 8px; align-items: end; }
.character-form fieldset { min-inline-size: 0; margin: 0; padding: 10px; border: 1px solid var(--zj-border); }
.character-row { margin-block-end: 10px; }
.character-details { margin-block-start: 8px; }
.asset-detail { white-space: pre-wrap; overflow-wrap: anywhere; }
.character-form textarea { resize: vertical; }
</style>
