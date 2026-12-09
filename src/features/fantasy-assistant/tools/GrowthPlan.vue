<script setup lang="ts">
import { PlusIcon, ResetIcon, TrashIcon } from '../../../ui/icons'
import { computed, onMounted, ref, shallowRef } from 'vue'
import type { CharacterDraft, CharacterStore } from '../../../contracts/characters'
import { Button, Dialog, SelectField, SurfacePanel, TextField } from '../../../ui'
import { growthOptions } from './growth'
import { newPlan, planGroups, planLine, summarizePlan } from './growth-plan'
import ToolSection from './ToolSection.vue'

const { store } = defineProps<{ store?: CharacterStore }>()
const roster = shallowRef<CharacterDraft[]>([])
const member = ref('')
const draft = ref<ReturnType<typeof newPlan>>()
const drafts = new Map<string, ReturnType<typeof newPlan>>()
const skill = ref('')
const resetOpen = ref(false)
const loading = ref(false)
const error = ref('')
const layout = computed(() => draft.value && summarizePlan(draft.value.lines, draft.value.ownedExp))
const amounts = computed(() => layout.value?.totals.filter(({ kind }) => kind === 'sum') ?? [])
const skills = computed(() => growthOptions.filter(({ value }) => value.startsWith('life-') && !draft.value?.lines.some(({ option }) => option === value)))
const groups = computed(() => {
  const rows = layout.value?.rows ?? []
  return [...planGroups.map((name) => ({ id: name as string, name: name as string, rows: rows.filter(({ line }) => line.group === name && !line.removable), remove: false })),
    ...rows.filter(({ line }) => line.removable).map((row) => ({ id: row.line.key, name: row.line.name, rows: [row], remove: true }))].filter(({ rows }) => rows.length)
})
const format = new Intl.NumberFormat('zh-CN')

function choose(id: string) {
  const role = roster.value.find((one) => one.id === id)
  if (!role) return
  if (member.value && draft.value) drafts.set(member.value, draft.value)
  member.value = id
  draft.value = drafts.get(id) ?? newPlan(role)
  skill.value = ''
}

async function loadRoster() {
  if (!store || loading.value) return
  loading.value = true
  error.value = ''
  try {
    roster.value = (await store.list()).map(({ draft }) => draft).filter(({ archived }) => !archived)
    if (roster.value.length) choose(roster.value[0].id)
  } catch { error.value = '无法读取角色档案。' }
  finally { loading.value = false }
}

function reset() {
  const role = roster.value.find(({ id }) => id === member.value)
  if (role) draft.value = newPlan(role)
  skill.value = ''
  resetOpen.value = false
}

function addSkill() {
  const item = skills.value.find(({ value }) => value === skill.value)
  if (!item || !draft.value) return
  draft.value.lines.push(planLine(item.value, '辅助', item.label, item.value, undefined, true))
  skill.value = ''
}

function removeSkill(id: string) {
  if (draft.value) draft.value.lines = draft.value.lines.filter(({ key }) => key !== id)
}

onMounted(loadRoster)
</script>

<template>
  <p v-if="loading" role="status" class="plan-note">正在读取角色档案…</p>
  <div v-else-if="error" role="alert" class="plan-actions"><span>{{ error }}</span><Button size="sm" @click="loadRoster">重试</Button></div>
  <p v-else-if="!draft || !layout" class="plan-note">先在角色页添加角色，即可带入养成数据。</p>
  <div v-else class="plan">
    <SurfacePanel variant="quiet" class="plan-toolbar">
      <SelectField :model-value="member" label="计算角色" :options="roster.map(({ id, name }) => ({ value: id, label: name }))" @update:model-value="choose" />
      <TextField v-model="draft.ownedExp" label="现有经验（点）" inputmode="numeric" :error="layout.invalidOwned ? '现有经验需为有效的非负整数' : undefined" />
      <Button size="sm" aria-label="恢复所选角色档案的当前等级" @click="resetOpen = true"><template #icon><ResetIcon class="zj-icon" aria-hidden="true" /></template>重置</Button>
      <span class="plan-note">仅试算，不修改角色</span>
    </SurfacePanel>
    <ToolSection title="总消耗" aria-live="polite">
      <p v-if="layout.errorCount" role="alert" class="plan-note">请先修正 {{ layout.errorCount }} 项输入，暂不汇总。</p>
      <p v-else-if="!layout.totals.length" class="plan-note">暂无消耗</p>
      <template v-else>
        <dl v-if="amounts.length" class="plan-amounts">
          <div v-for="item in amounts" :key="item.key">
            <dt>{{ item.label }}</dt><dd>{{ format.format(item.value) }}</dd>
            <small v-if="item.key === 'experience' && Number(draft.ownedExp) > 0">还需 {{ format.format(layout.remainingExp) }} 点</small>
          </div>
        </dl>
        <p v-if="layout.totals.some((item) => item.key === 'roleLevel' && item.value > Number(draft?.lines.find(({ key }) => key === 'role')?.to))" class="plan-note">计划人物等级尚未达到修炼要求。</p>
        <details>
          <summary>消耗明细</summary>
          <div class="plan-breakdown">
            <SurfacePanel v-for="item in layout.totals" :key="item.key" variant="quiet" class="plan-resource">
              <h3>{{ item.label }} <span>{{ item.kind === 'max' ? '最高要求 ' : '' }}{{ format.format(item.value) }}</span></h3>
              <dl>
                <template v-for="source in item.sources" :key="source.line.key">
                  <dt>{{ source.line.name }} {{ source.line.from }} → {{ source.line.to }}</dt><dd>{{ format.format(source.value) }}</dd>
                </template>
              </dl>
            </SurfacePanel>
          </div>
          <p v-if="layout.totals.some(({ key }) => key === 'dew')" class="plan-note">月华露为召唤兽升级的替代途径。</p>
          <p v-if="layout.totals.some(({ key }) => key === 'rounds')" class="plan-note">宠修按每项每 100 环 760 经验估算。</p>
          <p class="plan-note">剧情技能、育兽术暂不计入。</p>
        </details>
      </template>
    </ToolSection>
    <div class="plan-groups">
      <ToolSection v-for="group in groups" :key="group.id" :title="group.name">
        <template v-if="group.remove" #actions>
          <Button size="sm" variant="ghost" :aria-label="`删除${group.name}计算卡片`" @click="removeSkill(group.id)"><TrashIcon class="zj-icon" aria-hidden="true" /></Button>
        </template>
        <div class="plan-columns plan-note" aria-hidden="true"><span>项目</span><span>当前</span><span>目标</span></div>
        <div v-for="{ line, error: issue } in group.rows" :key="line.key" class="plan-item">
          <div class="plan-columns">
            <span>{{ line.name }} <small v-if="!line.recorded" class="plan-note">未记录</small></span>
            <TextField v-model="line.from" :label="`${line.name}当前`" inputmode="numeric" />
            <TextField v-model="line.to" :label="`${line.name}目标`" inputmode="numeric" />
          </div>
          <p v-if="issue" class="plan-note">{{ issue }}</p>
        </div>
      </ToolSection>
      <div v-if="skills.length" class="plan-actions">
        <SelectField v-model="skill" :options="skills" placeholder="选择辅助技能" label="新增辅助技能计算" />
        <Button size="sm" :disabled="!skill" @click="addSkill"><template #icon><PlusIcon class="zj-icon" aria-hidden="true" /></template>新增</Button>
      </div>
    </div>
  </div>
  <Dialog v-model:open="resetOpen" size="sm" title="重置当前角色的试算？" description="等级和经验将恢复为角色档案值，新增的辅助技能将移除。">
    <template #footer><Button @click="resetOpen = false">取消</Button><Button variant="primary" @click="reset">重置</Button></template>
  </Dialog>
</template>

<style scoped>
.plan, .plan-groups { display: grid; gap: 12px; }
.plan-groups { grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr)); align-items: start; }
.plan-toolbar, .plan-actions { display: flex; flex-wrap: wrap; align-items: end; gap: 8px 12px; }
.plan-toolbar { --zj-panel-padding: var(--mh-tool-section-padding, 12px); }
.plan-toolbar :deep(.zj-field) { flex: 0 1 175px; }
.plan-note { margin: 0; color: var(--mh-tool-muted, var(--zj-muted)); font-size: 12px; }
.plan-columns { display: grid; grid-template-columns: minmax(0, 1fr) repeat(2, minmax(0, 68px)); gap: 8px; align-items: center; }
.plan-columns :deep(.zj-field-label) { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
.plan-columns :deep(input) { text-align: end; font-variant-numeric: tabular-nums; }
.plan-item { display: grid; gap: 4px; }
.plan-amounts, .plan-breakdown { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 148px), 1fr)); gap: 8px; margin: 0; }
.plan-amounts > div { padding: 8px 10px; border-radius: var(--mh-tool-radius, var(--zj-radius)); background: var(--mh-tool-highlight, color-mix(in srgb, var(--zj-ink) 7%, transparent)); }
.plan-amounts dt, .plan-amounts small, .plan-resource dt { color: var(--zj-muted); font-size: 12px; }
.plan-amounts dd { font-size: 20px; }
.plan dd, .plan h3 { margin: 0; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.plan-breakdown { grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); margin-block: 8px; }
.plan-resource h3, .plan-resource dl { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; gap: 4px 8px; font-size: 13px; }
.plan-resource dl { margin: 6px 0 0; }
.plan details summary { cursor: pointer; }
</style>
