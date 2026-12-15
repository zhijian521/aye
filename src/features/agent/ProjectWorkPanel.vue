<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'

import { activeWork, workError, type AgentProject, type AgentProjects, type ProjectCheck, type ProjectWork, type WorkDecision } from '../../contracts/agent-projects'
import type { AgentAccount } from '../../contracts/agent-provider'
import { t } from '../../localization'
import { Button, SectionHeader, SelectField, StatusBadge, SurfacePanel, TextField, TextareaField } from '../../ui'

const props = defineProps<{ api: AgentProjects; account: AgentAccount | null; session: number; project?: AgentProject }>()
const works = ref<ProjectWork[]>([])
const selectedId = ref('')
const objective = ref('')
const files = ref('')
const checkType = ref<ProjectCheck['type']>('none')
const checkPath = ref('')
const checkModule = ref('')
const expected = ref('')
const submitting = ref(false)
const error = ref<ReturnType<typeof workError>>()
const receiptHeading = useTemplateRef<HTMLElement>('receiptHeading')
const selected = computed(() => works.value.find(work => work.id === selectedId.value))
const awaiting = computed(() => !!selected.value?.approval)
const available = computed(() => props.project && !works.value.some(work => work.projectId === props.project?.id && activeWork(work.status)))
const checks = computed(() => (['none', 'json', 'contains', 'wasm'] as const).map(value => ({ value, label: t(`agent.work.check.${value}`) })))
let generation = 0
let revision = 0
let timer: ReturnType<typeof setTimeout> | undefined

function displayDirectory(path: string) {
  return path.startsWith('\\\\?\\') ? path.slice(4) : path
}

async function refresh(scope: number) {
  const request = revision
  try {
    const result = await props.api.listWork(props.account)
    if (scope !== generation || request !== revision) return
    works.value = result.map(item => {
      const current = works.value.find(work => work.id === item.id)
      if (!current?.edits.some(edit => edit.recoveryText !== undefined)) return item
      return {
        ...item,
        edits: item.edits.map(edit => ({
          ...edit,
          recoveryText: current.edits.find(previous => previous.path === edit.path && previous.state === edit.state)?.recoveryText,
        })),
      }
    })
    if (!result.some(item => item.id === selectedId.value)) selectedId.value = result[0]?.id ?? ''
  } catch (reason) {
    if (scope === generation && request === revision) error.value = workError(reason)
  } finally {
    if (scope === generation) {
      timer = setTimeout(() => { void refresh(scope) }, works.value.some(item => activeWork(item.status)) ? 750 : 3000)
    }
  }
}

async function update(action: () => Promise<ProjectWork>) {
  if (submitting.value) return
  const scope = generation
  ++revision
  submitting.value = true
  error.value = undefined
  try {
    const work = await action()
    if (scope !== generation) return
    ++revision
    works.value = [work, ...works.value.filter(item => item.id !== work.id)]
    selectedId.value = work.id
  } catch (reason) {
    if (scope === generation) error.value = workError(reason)
  } finally {
    if (scope === generation) submitting.value = false
  }
}

function start() {
  const project = props.project
  if (!project || !available.value) return
  const check: ProjectCheck = checkType.value === 'json' ? { type: 'json', path: checkPath.value }
    : checkType.value === 'contains' ? { type: 'contains', path: checkPath.value, expected: expected.value }
    : checkType.value === 'wasm' ? { type: 'wasm', path: checkPath.value, module: checkModule.value } : { type: 'none' }
  void update(() => props.api.startWork(props.account, {
    projectId: project.id, objective: objective.value.trim(), paths: files.value.split(/\r?\n/).map(path => path.trim()).filter(Boolean), check,
  }))
}

async function decide(decision: WorkDecision, event?: MouseEvent) {
  if (event && event.detail > 1) return
  const work = selected.value
  if (!work || submitting.value) return
  const scope = generation
  await update(() => props.api.decideWork(props.account, work.id, work.approval, decision))
  await nextTick()
  if (scope === generation && selectedId.value === work.id) receiptHeading.value?.focus({ preventScroll: true })
}

watch(() => props.project?.id, () => {
  objective.value = ''
  files.value = ''
  checkType.value = 'none'
  checkPath.value = ''
  checkModule.value = ''
  expected.value = ''
})

watch([() => props.api, () => props.session, () => props.account?.origin, () => props.account?.userId], () => {
  clearTimeout(timer)
  works.value = []
  selectedId.value = ''
  error.value = undefined
  submitting.value = false
  void refresh(++generation)
}, { immediate: true, flush: 'sync' })

onBeforeUnmount(() => {
  ++generation
  clearTimeout(timer)
})
</script>

<template>
  <SurfacePanel as="section" variant="raised" class="project-work" aria-labelledby="project-work-title">
    <SectionHeader heading-id="project-work-title" :title="t('agent.work.title')" />
    <p v-if="error" role="alert">{{ t(`agent.work.error.${error}`) }}</p>
    <form v-if="project" class="work-fields" @submit.prevent="start">
      <TextareaField v-model="objective" :label="t('agent.work.objective')" :rows="2" :maxlength="2000" required />
      <TextareaField v-model="files" :label="t('agent.work.paths')" :rows="2" :description="t('agent.work.pathsHelp')" required />
      <SelectField :model-value="checkType" :label="t('agent.work.verification')" :options="checks"
        @update:model-value="value => { if (value === 'none' || value === 'json' || value === 'contains' || value === 'wasm') checkType = value }" />
      <TextField v-if="checkType !== 'none'" v-model="checkPath" :label="t('agent.work.checkPath')" required />
      <TextField v-if="checkType === 'wasm'" v-model="checkModule" :label="t('agent.work.checkModule')" required />
      <TextareaField v-if="checkType === 'contains'" v-model="expected" :label="t('agent.work.expected')" :rows="2" required />
      <p>{{ t('agent.work.share') }}</p>
      <div class="work-actions">
        <Button type="submit" size="sm" variant="primary" :disabled="submitting || !available">{{ t('agent.work.plan') }}</Button>
      </div>
    </form>
    <SelectField v-if="works.length" v-model="selectedId" :label="t('agent.work.history')" truncate
      :options="works.map(work => ({ value: work.id, label: work.objective + ' · ' + t(`agent.work.status.${work.status}`) }))" />
    <section v-if="selected" class="work-receipt" aria-labelledby="project-work-receipt">
      <div ref="receiptHeading" class="work-title" tabindex="-1">
        <SectionHeader heading-id="project-work-receipt" as="h3" :title="selected.objective">
          <template #badge><StatusBadge :tone="activeWork(selected.status) ? 'pending' : 'neutral'">{{ t(`agent.work.status.${selected.status}`) }}</StatusBadge></template>
        </SectionHeader>
      </div>
      <p>{{ displayDirectory(selected.directory) }} · {{ selected.service }} · {{ selected.model }}</p>
      <p v-if="selected.failure" role="alert">{{ t(`agent.work.error.${selected.failure}`) }}</p>
      <ol v-if="selected.steps.length" class="work-steps">
        <li v-for="(step, index) in selected.steps" :key="index">{{ step }}</li>
      </ol>
      <details v-for="edit in selected.edits" :key="edit.path" class="work-edit" :open="selected.status === 'awaitingEdit'">
        <summary>{{ edit.path }} · {{ t(`agent.work.file.${edit.state}`) }}</summary>
        <div class="work-diff">
          <div><p>{{ t('agent.work.before') }}</p><pre>{{ edit.before }}</pre></div>
          <div><p>{{ t('agent.work.after') }}</p><pre>{{ edit.after }}</pre></div>
        </div>
        <details v-if="edit.recoveryText !== undefined">
          <summary>{{ t('agent.work.recovery') }}</summary>
          <pre>{{ edit.recoveryText }}</pre>
        </details>
      </details>
      <p v-if="selected.status === 'awaitingEdit'" role="status">{{ t('agent.work.editNotice') }}</p>
      <template v-if="selected.check.type !== 'none' && selected.status !== 'planning'">
        <p>{{ t(`agent.work.check.${selected.check.type}`) }} · {{ selected.check.path }}</p>
        <p v-if="selected.check.type === 'wasm'">{{ t('agent.work.checkModule') }} · {{ selected.check.module }}</p>
        <pre v-if="selected.check.type === 'contains'">{{ selected.check.expected }}</pre>
      </template>
      <p v-if="selected.checkResult" role="status">
        {{ t(`agent.work.output.${selected.checkResult.output}`) }} · {{ t('agent.work.exitCode', { code: selected.checkResult.exitCode }) }}
      </p>
      <pre v-if="selected.checkResult?.detail">{{ selected.checkResult.detail }}</pre>
      <div :key="selected.approval ?? selected.status" class="work-actions">
        <Button v-if="awaiting" size="sm" variant="primary" :disabled="submitting" @click="event => decide('allow', event)">
          {{ t(selected.status === 'awaitingEdit' ? 'agent.work.allowEdit' : 'agent.work.allowCheck') }}
        </Button>
        <Button v-if="awaiting" size="sm" :disabled="submitting" @click="decide('deny')">{{ t('agent.work.deny') }}</Button>
        <Button v-if="awaiting || selected.status === 'planning'" size="sm" variant="ghost" :disabled="submitting" @click="decide('cancel')">{{ t('agent.work.cancel') }}</Button>
        <Button v-if="!activeWork(selected.status) && selected.edits.length" size="sm" :disabled="submitting" @click="decide('reconcile')">{{ t('agent.work.reconcile') }}</Button>
      </div>
    </section>
  </SurfacePanel>
</template>

<style scoped>
.project-work, .work-fields, .work-receipt {
  display: grid;
  gap: var(--zj-space-md);
  min-inline-size: 0;
}
.project-work p {
  margin: 0;
  overflow-wrap: anywhere;
}
.work-fields > p, .work-receipt > p {
  font-size: 13px;
  color: var(--zj-muted);
}
.work-receipt, .work-edit {
  padding-block-start: var(--zj-space-sm);
  border-top: 1px solid var(--zj-border);
}
.work-actions, .work-diff {
  display: flex;
  flex-wrap: wrap;
  gap: var(--zj-space-sm);
}
.work-diff > div {
  flex: 1 1 15rem;
  min-inline-size: 0;
}
.work-edit summary {
  cursor: pointer;
  overflow-wrap: anywhere;
}
.work-title { overflow-wrap: anywhere; }
.work-steps {
  margin: 0;
  padding-inline-start: var(--zj-space-xl);
  overflow-wrap: anywhere;
}
pre {
  margin: var(--zj-space-xs) 0;
  max-block-size: 13rem;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: 12px;
}
</style>
