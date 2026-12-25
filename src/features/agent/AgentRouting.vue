<script setup lang="ts">
import { projectEngines } from '../../contracts/agent-projects'
import { t } from '../../localization'
import { SectionHeader, SegmentedControl, SurfacePanel } from '../../ui'
import { defaultProjectEngine, type ProjectDirectory } from './project-directory'

const props = defineProps<{ directory: ProjectDirectory }>()
const { catalog, busy, savingEngine, error } = props.directory
const engines = Object.entries(projectEngines).map(([value, label]) => ({ value, label }))

function setEngine(engine: string) {
    if (engine === 'opencode' || engine === 'codex') void props.directory.setEngine(engine)
}
</script>

<template>
    <SurfacePanel as="section" variant="raised" class="agent-routing" aria-labelledby="agent-routing-title">
        <SectionHeader
            heading-id="agent-routing-title"
            :title="t('agent.routes.engine')"
            :description="t('agent.routes.hint')"
        >
            <template #actions>
                <SegmentedControl
                    :model-value="catalog.engine ?? defaultProjectEngine"
                    :options="engines"
                    :label="t('agent.routes.engine')"
                    :disabled="!!busy || savingEngine"
                    @update:model-value="setEngine"
                />
            </template>
        </SectionHeader>
        <p v-if="error" role="alert">{{ t(`agent.projects.error.${error}`) }}</p>
    </SurfacePanel>
</template>

<style scoped>
p[role='alert'] {
    margin: var(--zj-space-sm) 0 0;
    font-size: var(--zj-text-caption);
    color: var(--zj-status-warning-ink);
}
</style>
