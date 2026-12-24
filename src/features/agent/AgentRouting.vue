<script setup lang="ts">
import { projectEngines } from '../../contracts/agent-projects'
import { t } from '../../localization'
import { SegmentedControl, SurfacePanel } from '../../ui'
import type { ProjectDirectory } from './project-directory'

const props = defineProps<{ directory: ProjectDirectory }>()
const { catalog, busy, savingEngine, error } = props.directory
const engines = Object.entries(projectEngines).map(([value, label]) => ({ value, label }))

function setEngine(engine: string) {
    if (engine === 'opencode' || engine === 'codex') void props.directory.setEngine(engine)
}
</script>

<template>
    <SurfacePanel as="section" variant="raised" class="agent-routing" aria-labelledby="agent-routing-title">
        <div>
            <h2 id="agent-routing-title">{{ t('agent.routes.engine') }}</h2>
            <p>{{ t('agent.routes.hint') }}</p>
        </div>
        <SegmentedControl
            :model-value="catalog.engine ?? 'opencode'"
            :options="engines"
            :label="t('agent.routes.engine')"
            :disabled="!!busy || savingEngine"
            @update:model-value="setEngine"
        />
        <p v-if="error" role="alert">{{ t(`agent.projects.error.${error}`) }}</p>
    </SurfacePanel>
</template>

<style scoped>
.agent-routing {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--zj-space-md);
    flex-wrap: wrap;
}
.agent-routing > div:first-child {
    flex: 1 1 16rem;
}
h2 {
    margin: 0;
    font-size: var(--zj-text-title);
    font-weight: 400;
}
p {
    margin: var(--zj-space-xs) 0 0;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
    line-height: 1.6;
}
p[role='alert'] {
    color: var(--zj-status-warning-ink);
}
</style>
