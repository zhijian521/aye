<script setup lang="ts">
import { computed, onMounted, ref, useTemplateRef } from 'vue'

import { agentEngineError, type AgentEngine, type AgentEngineError, type AgentEngineInfo } from '../../contracts/agent-engine'
import { t } from '../../localization'
import { Button, PageHeading, StatusBadge, SurfacePanel, ZhijianIcons } from '../../ui'

const props = defineProps<{ description: string; engine?: AgentEngine }>()
const info = ref<AgentEngineInfo>()
const error = ref<AgentEngineError | undefined>(props.engine ? undefined : 'unsupported')
const checking = ref(!!props.engine)
const choosing = ref(false)
const retryButton = useTemplateRef<InstanceType<typeof Button>>('retryButton')
const canCheck = computed(() => !!props.engine && error.value !== 'unsupported')
let request = 0

const status = computed(() => {
  if (checking.value) return t('agent.checking')
  if (error.value === 'unsupported') return t('agent.desktop')
  if (error.value === 'missing') return t('agent.notFound')
  return error.value ? t('agent.problem') : t('agent.ready')
})
const detail = computed(() => {
  if (checking.value) return t('agent.checkDetail')
  return error.value ? t(`agent.${error.value}`) : t('agent.readyDetail')
})

onMounted(() => { void check() })

async function check(reset = false) {
  if (!props.engine) return
  if (reset) {
    retryButton.value?.$el.focus({ preventScroll: true })
    info.value = undefined
  }
  const current = ++request
  checking.value = true
  error.value = undefined
  try {
    const result = await props.engine.check(reset)
    if (current === request) info.value = result
  } catch (reason) {
    if (current !== request) return
    info.value = undefined
    error.value = agentEngineError(reason)
  } finally {
    if (current === request) checking.value = false
  }
}

async function choose() {
  if (!props.engine || choosing.value) return
  choosing.value = true
  try {
    if (await props.engine.choose()) {
      info.value = undefined
      void check()
    }
  } catch {
    ++request
    checking.value = false
    error.value = 'dialog'
  } finally {
    choosing.value = false
  }
}
</script>

<template>
  <div>
    <PageHeading title="Agent" :description="description" />
    <SurfacePanel as="section" variant="glass" class="agent-engine" aria-labelledby="engine-title">
      <header class="engine-header">
        <div class="agent-mark" aria-hidden="true"><ZhijianIcons.AgentIcon class="zj-icon" /></div>
        <h2 id="engine-title">{{ t('agent.title') }}</h2>
        <StatusBadge dot :tone="!canCheck ? 'neutral' : checking ? 'pending' : error ? 'warning' : 'success'">
          {{ status }}
        </StatusBadge>
      </header>
      <p role="status" class="engine-detail">{{ detail }}</p>
      <template v-if="canCheck">
        <dl class="engine-info">
          <dt>{{ t('agent.version') }}</dt>
          <dd>{{ info?.version ?? '—' }}</dd>
          <dt>{{ t('agent.source') }}</dt>
          <dd>{{ info ? t(info.manual ? 'agent.selected' : 'agent.detected') : '—' }}</dd>
          <dt>{{ t('agent.path') }}</dt>
          <dd class="engine-path">{{ info?.path ?? '—' }}</dd>
          <dt>{{ t('agent.model') }}</dt>
          <dd>{{ t('agent.unconfigured') }}</dd>
        </dl>
        <div class="engine-actions">
          <Button v-if="info?.manual || error" class="engine-auto" variant="ghost" size="sm" :disabled="choosing || checking" @click="check(true)">
            {{ t('agent.detect') }}
          </Button>
          <Button ref="retryButton" :loading="checking" :disabled="choosing" @click="check()">
            <template #icon><ZhijianIcons.RefreshIcon class="zj-icon" /></template>
            {{ t('agent.retry') }}
          </Button>
          <Button variant="primary" :loading="choosing" @click="choose">
            <template #icon><ZhijianIcons.FolderOpenIcon class="zj-icon" /></template>
            {{ t(info ? 'agent.change' : 'agent.choose') }}
          </Button>
        </div>
      </template>
    </SurfacePanel>
    <p v-if="canCheck" class="engine-privacy">{{ t('agent.privacy') }}</p>
  </div>
</template>

<style scoped>
.agent-engine {
  --zj-panel-padding: clamp(16px, 3vw, 24px);
  max-inline-size: 42rem;
  margin-block-start: 24px;
}
.engine-header, .engine-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.engine-header h2 {
  flex: 1 1 auto;
  margin: 0 4px;
  font-size: 17px;
  font-weight: 400;
}
.agent-mark {
  --zj-icon-accent: var(--zj-rail-current-icon-outline);
  display: grid;
  place-items: center;
  inline-size: 38px;
  block-size: 38px;
  border-radius: var(--zj-radius);
  background: var(--zj-rail-selected);
  color: var(--zj-rail-current-ink, var(--zj-inverse-ink));
}
.agent-mark .zj-icon { inline-size: 21px; block-size: 21px; }
.engine-detail, .engine-privacy {
  max-inline-size: 42rem;
  margin: 14px 0 0;
  color: var(--zj-heading-muted);
  font-size: 13px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.engine-privacy { font-size: 12px; }
.engine-info {
  display: grid;
  grid-template-columns: minmax(0, max-content) minmax(0, 1fr);
  gap: 12px 24px;
  margin: 16px 0;
  padding-block: 16px;
  border-block: 1px solid var(--zj-border);
  font-size: 13px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.engine-info dt { color: var(--zj-heading-muted); }
.engine-info dd { margin: 0; }
.engine-path { user-select: text; }
.engine-actions { justify-content: flex-end; }
.engine-auto { margin-inline-end: auto; }
</style>
