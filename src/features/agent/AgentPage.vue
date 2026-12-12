<script setup lang="ts">
import { t } from '../../localization'
import { AgentIcon } from '../../ui/icons'

import { PageHeading, SurfacePanel } from '../../ui'

defineProps<{ description: string }>()
</script>

<template>
  <div>
    <PageHeading title="Agent" :description="description" />
    <SurfacePanel as="section" variant="glass" class="agent-preview" aria-labelledby="agent-preview-title">
      <div class="agent-mark" aria-hidden="true"><AgentIcon class="zj-icon" /></div>
      <div class="agent-copy">
        <p class="agent-status"><span aria-hidden="true"></span>{{ t('agent.notConnected') }}</p>
        <h2 id="agent-preview-title">{{ t('agent.heading') }}</h2>
        <p>{{ t('agent.preview') }}</p>
      </div>
    </SurfacePanel>
  </div>
</template>

<style scoped>
.agent-preview {
  --zj-panel-padding: clamp(16px, 3vw, 28px);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px 18px;
  max-inline-size: 42rem;
  margin-block-start: 24px;
}
.agent-mark {
  --zj-icon-accent: var(--zj-rail-current-icon-outline);
  display: grid;
  place-items: center;
  inline-size: 46px;
  block-size: 46px;
  border: 1px solid #ffffff30;
  border-radius: 10px;
  background: var(--zj-rail-selected);
  color: var(--zj-rail-current-ink, var(--zj-inverse-ink));
  box-shadow: inset 0 1px #ffffff24, 0 2px 6px #292d2933;
}
.agent-mark .zj-icon { inline-size: 23px; block-size: 23px; }
.agent-copy { flex: 1 1 13rem; min-inline-size: 0; }
.agent-copy h2 { margin: 3px 0 4px; font-size: 17px; }
.agent-copy p { margin: 0; color: var(--zj-heading-muted); font-size: 13px; overflow-wrap: anywhere; }
.agent-status { display: flex; align-items: center; gap: 6px; }
.agent-status > span { inline-size: 5px; block-size: 5px; border-radius: 50%; background: currentColor; }
</style>
