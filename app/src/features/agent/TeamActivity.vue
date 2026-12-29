<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { awaitingWorkApproval, stoppableTeamWork, type TeamActivity } from '../../contracts/agent-projects'
import { t } from '../../localization'
import { Button, Dialog, EmptyState, IconButton, IndicatorDot, StatusBadge, ZhijianIcons } from '../../ui'
import type { TeamActivityState } from './team-activity'

const { state } = defineProps<{ state: TeamActivityState }>()
const open = ref(false)
const label = computed(() =>
    state.tasks.value.length
        ? t('agent.activity.count', { count: state.tasks.value.length })
        : t('agent.activity.title'),
)
watch(state.session, () => (open.value = false), { flush: 'sync' })

function openTask(task: TeamActivity) {
    open.value = false
    state.open(task)
}
</script>

<template>
    <IconButton
        :icon="ZhijianIcons.ActivityIcon"
        :label="label"
        :title="t('agent.activity.title')"
        aria-haspopup="dialog"
        @click="open = true"
    >
        <template v-if="state.unread.value.size" #indicator><IndicatorDot /></template>
    </IconButton>
    <Dialog v-if="open" v-model:open="open" :title="t('agent.activity.title')" :close-label="t('common.closeDialog')">
        <EmptyState v-if="!state.tasks.value.length" :title="t('agent.activity.empty')" />
        <p v-if="state.error.value" class="activity-error" role="alert">
            {{ t(`agent.work.error.${state.error.value}`) }}
        </p>
        <ul v-if="state.tasks.value.length" class="activity-list">
            <li v-for="task in state.tasks.value" :key="task.id" class="activity-row">
                <div class="activity-main">
                    <span class="activity-title">{{ task.objective }}</span>
                    <div class="activity-status">
                        <StatusBadge :tone="awaitingWorkApproval(task.status) ? 'warning' : 'neutral'">
                            {{ t(`agent.work.status.${task.status}`) }}
                        </StatusBadge>
                        <span v-if="task.unread">{{ t('agent.library.unread') }}</span>
                    </div>
                </div>
                <div class="activity-actions">
                    <Button size="sm" variant="ghost" @click="openTask(task)">
                        {{ t(awaitingWorkApproval(task.status) ? 'agent.activity.review' : 'agent.activity.open') }}
                    </Button>
                    <Button
                        v-if="stoppableTeamWork(task.status)"
                        size="sm"
                        variant="ghost"
                        :disabled="!!state.stopping.value"
                        @click="state.stop(task)"
                    >
                        {{ t('agent.activity.stop') }}
                    </Button>
                </div>
                <details v-if="task.steps.length" class="activity-steps">
                    <summary>
                        {{
                            t('agent.activity.progress', {
                                done: task.steps.filter((step) => step.status === 'completed').length,
                                count: task.steps.length,
                            })
                        }}
                    </summary>
                    <ul>
                        <li v-for="step in task.steps" :key="step.id">
                            {{ step.objective }} · {{ t(`agent.work.status.${step.status}`) }}
                        </li>
                    </ul>
                </details>
            </li>
        </ul>
    </Dialog>
</template>

<style scoped>
.activity-list {
    display: grid;
    list-style: none;
    margin: 0;
    padding: 0;
}
.activity-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    gap: var(--zj-space-xs) var(--zj-space-sm);
    padding-block: var(--zj-space-sm);
}
.activity-row + .activity-row {
    border-block-start: 1px solid var(--zj-border);
}
.activity-main {
    display: grid;
    gap: var(--zj-space-xs);
}
.activity-title {
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
}
.activity-actions,
.activity-status {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--zj-space-xs);
}
.activity-status,
.activity-steps {
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
}
.activity-steps {
    grid-column: 1 / -1;
    overflow-wrap: anywhere;
}
.activity-steps summary {
    cursor: pointer;
}
.activity-error {
    color: var(--zj-status-danger-ink);
}
</style>
