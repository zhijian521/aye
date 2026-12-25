<script setup lang="ts">
import { computed, onMounted, ref, useTemplateRef } from 'vue'

import { projectEngines, type ProjectWork } from '../../contracts/agent-projects'
import { t } from '../../localization'
import { IconButton, SegmentedControl, ZhijianIcons } from '../../ui'
import { projectDirectoryLabel } from './project-directory'
import ProjectNative from './ProjectNative.vue'

const { item, initial } = defineProps<{ item: ProjectWork; initial: 'changes' | 'activity' }>()
const emit = defineEmits<{ close: [] }>()
const tab = ref(initial)
const tabs = computed(() =>
    (['changes', 'activity'] as const).map((value) => ({ value, label: t(`agent.review.${value}`) })),
)
const close = useTemplateRef('close')
onMounted(() => close.value?.$el.focus({ preventScroll: true }))
</script>

<template>
    <aside class="review" :aria-label="t('agent.review.title')" @keydown.esc.stop.prevent="emit('close')">
        <header>
            <SegmentedControl v-model="tab" :options="tabs" :label="t('agent.review.title')" />
            <IconButton
                ref="close"
                :label="t('common.closeDialog')"
                :icon="ZhijianIcons.CloseIcon"
                @click="emit('close')"
            />
        </header>
        <div class="review-content">
            <template v-if="item.permission === 'native'">
                <p>{{ projectDirectoryLabel(item.directory) }}</p>
                <p>{{ item.service }} · {{ item.model }} · {{ t('agent.permission.native') }}</p>
                <ProjectNative :item="item" :review="tab" />
            </template>
            <template v-else-if="tab === 'changes'">
                <p>{{ t('agent.controls.changes', { count: item.edits.length }) }}</p>
                <details v-for="edit in item.edits" :key="edit.path" open>
                    <summary>
                        {{ edit.path }} · <template v-if="!edit.before">{{ t('agent.review.create') }} · </template
                        >{{ t(`agent.work.file.${edit.state}`) }}
                    </summary>
                    <pre v-if="edit.before" class="removed" :aria-label="t('agent.work.before')">{{ edit.before }}</pre>
                    <pre v-if="edit.after" class="added" :aria-label="t('agent.work.after')">{{ edit.after }}</pre>
                    <details v-if="edit.recoveryText !== undefined">
                        <summary>{{ t('agent.work.recovery') }}</summary>
                        <pre>{{ edit.recoveryText }}</pre>
                    </details>
                </details>
            </template>
            <template v-else>
                <p>{{ projectDirectoryLabel(item.directory) }}</p>
                <p>
                    {{ projectEngines[item.engine ?? 'codex'] }} · {{ item.service }} · {{ item.model }} ·
                    {{ t(`agent.scope.${item.access ?? 'selected'}`) }} · {{ t(`agent.work.status.${item.status}`) }}
                </p>
                <p v-for="file in item.paths" :key="file">{{ file }}</p>
                <details
                    v-for="(event, index) in item.activity"
                    :key="event.tool + index"
                    :open="
                        !!event.failure || ['read', 'automatic', 'overview', 'attached', 'summary'].includes(event.tool)
                    "
                >
                    <summary>{{ t(`agent.scope.tool.${event.tool}`) }} · {{ event.references.length }}</summary>
                    <p v-if="event.failure">{{ t(`agent.work.error.${event.failure}`) }}</p>
                    <pre v-if="event.references.length">{{ event.references.join('\n') }}</pre>
                </details>
                <p v-for="(step, index) in item.steps" :key="index">{{ step }}</p>
                <p v-if="item.check.type !== 'none'">{{ t(`agent.work.check.${item.check.type}`) }}</p>
                <p v-if="item.checkResult">
                    {{
                        item.check.type === 'written' && item.checkResult.output === 'passed'
                            ? t('agent.work.writtenOk')
                            : t(`agent.work.output.${item.checkResult.output}`)
                    }}
                </p>
                <pre v-if="item.checkResult?.detail">{{ item.checkResult.detail }}</pre>
                <p v-if="item.check.type !== 'wasm' || !item.checkResult">{{ t('agent.work.untested') }}</p>
                <p v-else>{{ t('agent.work.exitCode', { code: item.checkResult.exitCode }) }}</p>
            </template>
        </div>
    </aside>
</template>

<style scoped>
.review {
    display: flex;
    flex-direction: column;
    min-block-size: 0;
    min-inline-size: 0;
    flex: 0 0 39%;
    border-inline-start: 1px solid var(--zj-border);
    padding-inline-start: var(--zj-space-md);
}
header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
}
.review-content {
    flex: 1;
    overflow: auto;
    user-select: text;
    overflow-wrap: anywhere;
    font-size: var(--zj-text-control);
}
p {
    color: var(--zj-muted);
}
details {
    border-block-start: 1px solid var(--zj-border);
}
summary {
    padding-block: var(--zj-space-md);
    cursor: pointer;
}
pre {
    margin: 0;
    padding: 10px;
    background: var(--zj-control-track);
    white-space: pre-wrap;
    font-size: var(--zj-text-caption);
}
.removed {
    background: color-mix(in srgb, var(--zj-status-danger-ink) 9%, transparent);
    border-inline-start: 2px solid var(--zj-status-danger-ink);
}
.added {
    background: color-mix(in srgb, var(--zj-status-success-ink) 9%, transparent);
    border-inline-start: 2px solid var(--zj-status-success-ink);
}
</style>
