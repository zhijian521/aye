<script setup lang="ts">
import { t } from '../localization'
import { CloudAlertIcon, CloudCheckIcon, CloudIcon, RefreshIcon } from '../ui/icons'
import { computed, onUnmounted, ref, watch } from 'vue'
import type { NotesWorkspace } from '../features/notes/notes-workspace'
import type { HabitSync } from '../features/project-todos/habits/habit-sync'
import type { ProjectTodosSync } from '../features/project-todos/project-todos-sync'

const props = defineProps<{
    projects: ProjectTodosSync
    habits: HabitSync
    notes?: NotesWorkspace['sync']
    home?: {
        session?: number
        syncing: boolean
        error: string
        conflict: string
        lastSynced: number
        retry: () => Promise<void>
    }
}>()
const emit = defineEmits<{ openSettings: []; openNotesConflict: [] }>()
const recentlySynced = ref(false)
const actionFocused = ref(false)
const scope = computed(() => (props.home ? 'home' : props.notes ? 'notes' : 'todos'))
const session = computed(() =>
    props.home ? props.home.session : props.notes ? props.notes.session.value : props.projects.session.value,
)
const lastSynced = computed(() =>
    props.home
        ? props.home.lastSynced
        : props.notes
          ? props.notes.lastSynced.value
          : Math.max(props.projects.lastSynced.value, props.habits.lastSynced.value),
)
let timer: ReturnType<typeof setTimeout> | undefined
watch(
    [lastSynced, scope],
    ([time]) => {
        clearTimeout(timer)
        const remaining = 3_000 - (Date.now() - time)
        recentlySynced.value = time > 0 && remaining > 0
        if (recentlySynced.value)
            timer = setTimeout(() => {
                recentlySynced.value = false
            }, remaining)
    },
    { immediate: true },
)
watch([session, scope], () => {
    actionFocused.value = false
})
onUnmounted(() => clearTimeout(timer))
const status = computed(() => {
    if (!props.home && !props.notes && props.projects.transfer?.failure.value)
        return props.projects.transfer.conflict.value ? 'conflict' : 'tasksOffline'
    if (!session.value) return ''
    if (props.home) {
        if (props.home.conflict) return 'workbenchConflict'
        if (props.home.syncing) return 'syncing'
        if (props.home.error) return 'workbenchOffline'
        return recentlySynced.value ? 'done' : ''
    }
    if (props.notes) {
        if (props.notes.conflict.value) return 'conflict'
        if (props.notes.status.value === 'offline') return 'notesOffline'
        if (props.notes.applyingChanges.value) return 'syncing'
        return recentlySynced.value ? 'done' : ''
    }
    const { kind } = props.projects.state.value
    if (kind === 'conflict') return 'conflict'
    if (kind === 'offline' || kind === 'capacity' || kind === 'error') return 'tasksOffline'
    if (props.habits.state.value === 'offline') return 'habitsOffline'
    if (props.projects.writing.value || props.projects.applyingChanges.value || props.habits.dirty.value)
        return 'syncing'
    return recentlySynced.value ? 'done' : ''
})
const label = computed(() => (status.value ? t(`sync.${status.value}`) : ''))
const workbenchConflict = computed(() => !!props.home?.conflict)
const attention = computed(() => !!label.value && status.value !== 'done' && status.value !== 'syncing')
const actionable = computed(() => attention.value && !workbenchConflict.value)
const actionDisabled = computed(
    () => workbenchConflict.value || !!props.home?.syncing || props.notes?.status.value === 'syncing',
)
const isButton = computed(() => actionable.value || actionFocused.value)
const actionLabel = computed(() => {
    if (props.home) return t('sync.retryWorkbench')
    if (!props.notes) return t('sync.openSettings')
    return t(props.notes.conflict.value ? 'sync.reviewNotes' : 'sync.syncNotesNow')
})
const visibleLabel = computed(
    () =>
        label.value ||
        (actionFocused.value ? t(props.home ? 'sync.workbench' : props.notes ? 'sync.notes' : 'sync.tasks') : ''),
)
const icon = computed(() => {
    if (attention.value) return CloudAlertIcon
    if (status.value === 'done') return CloudCheckIcon
    return status.value === 'syncing' ? RefreshIcon : CloudIcon
})

function activate() {
    if (!isButton.value || actionDisabled.value) return
    if (props.home) void props.home.retry()
    else if (!props.notes) emit('openSettings')
    else if (props.notes.conflict.value) emit('openNotesConflict')
    else void props.notes.sync()
}
</script>

<template>
    <span v-if="session" class="workspace-sync">
        <span class="workspace-sync-announcement" role="status">{{ label }}</span>
        <Transition name="workspace-sync-fade">
            <span v-if="visibleLabel" class="workspace-sync-content">
                <component
                    :is="isButton ? 'button' : 'span'"
                    class="workspace-sync-label"
                    :type="isButton ? 'button' : undefined"
                    :aria-hidden="isButton ? undefined : true"
                    :aria-label="
                        isButton ? t('sync.actionLabel', { status: visibleLabel, action: actionLabel }) : undefined
                    "
                    :aria-disabled="isButton && actionDisabled ? true : undefined"
                    :title="isButton ? actionLabel : undefined"
                    @focus="actionFocused = true"
                    @blur="actionFocused = false"
                    @click="activate"
                >
                    <component :is="icon" aria-hidden="true" />
                    <span class="workspace-sync-text">{{ visibleLabel }}</span>
                </component>
            </span>
        </Transition>
    </span>
</template>

<style scoped>
.workspace-sync {
    display: flex;
    align-items: center;
    inline-size: 6.25rem;
    flex: 0 1 6.25rem;
    min-inline-size: 0;
    color: var(--zj-muted);
}
.workspace-sync-announcement {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
}
.workspace-sync-content {
    display: flex;
    min-inline-size: 0;
}
.workspace-sync-text {
    overflow: hidden;
    text-overflow: ellipsis;
}
:global(html[lang='en-US'] .workspace-sync) {
    inline-size: 8.5rem;
    flex-basis: 8.5rem;
}
.workspace-sync-label {
    display: flex;
    align-items: center;
    gap: 4px;
    min-inline-size: 0;
    min-block-size: 24px;
    padding: 0 3px;
    border: 0;
    border-radius: 5px;
    color: inherit;
    background: transparent;
    font: inherit;
    font-size: var(--zj-text-fine, 11px);
    font-weight: 400;
    line-height: 1;
    white-space: nowrap;
}
button.workspace-sync-label:hover {
    background: var(--zj-menu-hover);
}
.workspace-sync-content svg {
    --zj-icon-stroke-width: 1.5;
    display: block;
    flex: none;
    inline-size: 13px;
    block-size: 13px;
}
.workspace-sync-fade-enter-active,
.workspace-sync-fade-leave-active {
    transition: opacity 150ms ease;
}
.workspace-sync-fade-enter-from,
.workspace-sync-fade-leave-to {
    opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
    .workspace-sync-fade-enter-active,
    .workspace-sync-fade-leave-active {
        transition: none;
    }
}
</style>
