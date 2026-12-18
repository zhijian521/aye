<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'

import { activeWork, type AgentProject, type AgentProjects, type ProjectCheck, type WorkDecision } from '../../contracts/agent-projects'
import type { AgentAccount } from '../../contracts/agent-provider'
import { t } from '../../localization'
import { Button, SelectField, StatusBadge, TextField, TextareaField, ZhijianIcons } from '../../ui'
import ChatComposer from '../../shared/chat/ChatComposer.vue'

import { projectDirectoryLabel } from './project-directory'
import type { ProjectWorkState } from './project-work'

const props = defineProps<{
  api: AgentProjects; account: AgentAccount | null; session: number; project?: AgentProject; work: ProjectWorkState
}>()
const emit = defineEmits<{ focusProjectPicker: [] }>()
const { works, selectedId, sidebarSelection, submitting, error, update } = props.work
const objective = ref('')
const files = ref('')
const checkType = ref<ProjectCheck['type']>('none')
const checkPath = ref('')
const checkModule = ref('')
const expected = ref('')
const composer = useTemplateRef<InstanceType<typeof ChatComposer>>('composer')
const optionsOpen = ref(false)
const receiptHeading = useTemplateRef<HTMLElement>('receiptHeading')
const selected = computed(() => works.value.find(work => work.id === selectedId.value))
const awaiting = computed(() => !!selected.value?.approval)
const available = computed(() => props.project && !works.value.some(work => work.projectId === props.project?.id && activeWork(work.status)))
const canStart = computed(() => !!available.value && !submitting.value && !!objective.value.trim() && !!files.value.trim()
  && (checkType.value === 'none' || !!checkPath.value.trim())
  && (checkType.value !== 'wasm' || !!checkModule.value.trim())
  && (checkType.value !== 'contains' || !!expected.value.trim()))
const checks = computed(() => (['none', 'json', 'contains', 'wasm'] as const).map(value => ({ value, label: t(`agent.work.check.${value}`) })))

function start() {
  const project = props.project
  if (!project || !canStart.value) return
  const check: ProjectCheck = checkType.value === 'json' ? { type: 'json', path: checkPath.value }
    : checkType.value === 'contains' ? { type: 'contains', path: checkPath.value, expected: expected.value }
    : checkType.value === 'wasm' ? { type: 'wasm', path: checkPath.value, module: checkModule.value } : { type: 'none' }
  void update(() => props.api.startWork(props.account, {
    projectId: project.id, objective: objective.value.trim(), paths: files.value.split(/\r?\n/).map(path => path.trim()).filter(Boolean), check,
  }), true)
}

async function decide(decision: WorkDecision, event?: MouseEvent) {
  if (event && event.detail > 1) return
  const work = selected.value
  if (!work || submitting.value) return
  const session = props.session
  await update(() => props.api.decideWork(props.account, work.id, work.approval, decision))
  await nextTick()
  if (session === props.session && selectedId.value === work.id) receiptHeading.value?.focus({ preventScroll: true })
}

function resetDraft() {
  objective.value = ''
  files.value = ''
  checkType.value = 'none'
  checkPath.value = ''
  checkModule.value = ''
  expected.value = ''
  optionsOpen.value = false
}

watch([() => props.project?.id, () => props.session], resetDraft)

watch(sidebarSelection, async selection => {
  if (selection?.id === '') {
    resetDraft()
    if (selection.draft) {
      objective.value = selection.draft
      delete selection.draft
    }
  }
  await nextTick()
  if (selection !== sidebarSelection.value) return
  if (selection?.id) receiptHeading.value?.scrollIntoView({ block: 'nearest' })
  else if (selection && composer.value) composer.value.focus()
  else if (selection) emit('focusProjectPicker')
}, { immediate: true, flush: 'post' })
</script>

<template>
  <div class="project-work">
    <h1>{{ t('agent.nav.development') }}</h1>
    <div class="work-transcript">
      <slot />
      <p v-if="error" role="alert">{{ t(`agent.work.error.${error}`) }}</p>
    <section v-if="selected" :key="selected.id" class="work-receipt" aria-labelledby="project-work-receipt">
      <div ref="receiptHeading" class="work-title" tabindex="-1">
        <h2 id="project-work-receipt">{{ selected.objective }}</h2>
      </div>
      <p><StatusBadge :tone="activeWork(selected.status) ? 'pending' : 'neutral'">{{ t(`agent.work.status.${selected.status}`) }}</StatusBadge>
        {{ projectDirectoryLabel(selected.directory) }} · {{ selected.service }} · {{ selected.model }}</p>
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
    </div>
    <ChatComposer v-if="project && !selected" ref="composer" v-model="objective"
      :label="t('agent.work.objective')" :placeholder="t('agent.work.objectivePlaceholder')" :max-length="2000"
      :can-send="canStart" :send-label="t('agent.work.plan')" :stop-label="t('agent.chat.stop')" @submit="start">
      <template #attachments>
        <span class="work-directory" :title="projectDirectoryLabel(project.path)">
          <ZhijianIcons.FolderIcon class="zj-icon" aria-hidden="true" />{{ projectDirectoryLabel(project.path) }}
        </span>
      </template>
      <template #options>
        <Button size="sm" variant="ghost" :aria-expanded="optionsOpen" @click="optionsOpen = !optionsOpen">
          {{ t('agent.work.options') }}<ZhijianIcons.ChevronDownIcon class="zj-icon" aria-hidden="true" />
        </Button>
      </template>
      <div v-show="optionsOpen" class="work-fields">
        <TextareaField v-model="files" :label="t('agent.work.paths')" :rows="2" :description="t('agent.work.pathsHelp')" required />
        <SelectField :model-value="checkType" :label="t('agent.work.verification')" :options="checks"
          @update:model-value="value => { if (value === 'none' || value === 'json' || value === 'contains' || value === 'wasm') checkType = value }" />
        <TextField v-if="checkType !== 'none'" v-model="checkPath" :label="t('agent.work.checkPath')" required />
        <TextField v-if="checkType === 'wasm'" v-model="checkModule" :label="t('agent.work.checkModule')" required />
        <TextareaField v-if="checkType === 'contains'" v-model="expected" :label="t('agent.work.expected')" :rows="2" required />
        <p>{{ t('agent.work.share') }}</p>
      </div>
    </ChatComposer>
    <p v-if="project && !selected && !optionsOpen && !files.trim()" class="work-hint">{{ t('agent.work.chooseFiles') }}</p>
  </div>
</template>

<style scoped>
.project-work { display: flex; flex: 1; flex-direction: column; gap: var(--zj-space-sm); min-block-size: 0; min-inline-size: 0; }
.project-work h1 { margin: 0; font-size: var(--zj-heading-size, var(--zj-text-heading, 18px)); font-weight: 400; }
.work-transcript { flex: 1; min-block-size: 0; overflow-y: auto; overscroll-behavior: contain; padding-inline-end: 6px; scrollbar-gutter: stable; }
.work-fields, .work-receipt {
  display: grid;
  gap: var(--zj-space-md);
  min-inline-size: 0;
}
.project-work p {
  margin: 0;
  overflow-wrap: anywhere;
}
.work-fields > p, .work-receipt > p, .work-hint, .work-directory {
  font-size: var(--zj-text-control, 13px);
  color: var(--zj-muted);
}
.work-fields { max-block-size: min(15rem, 31dvh); overflow-y: auto; padding: 6px 3px; border-block-start: 1px solid var(--zj-border); }
.work-edit {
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
.work-title { display: flex; justify-content: end; overflow-wrap: anywhere; }
.work-title h2 { max-inline-size: 85%; margin: 8px 0; padding: 8px 12px; border-radius: var(--zj-radius); background: var(--zj-rail-selected); color: var(--zj-rail-current-ink, var(--zj-inverse-ink)); font-size: var(--zj-text-body, 14px); font-weight: 400; white-space: pre-wrap; }
.work-directory { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.work-directory .zj-icon { vertical-align: middle; margin-inline-end: 4px; }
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
  font-size: var(--zj-text-caption, 12px);
}
</style>
