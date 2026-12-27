<script setup lang="ts">
import { formatDateKey, formatDateTime, t } from '../../localization'
import { ChevronRightIcon, CloudIcon } from '../../ui/icons'
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'

import { Button, ConfirmDialog, StatusBadge, SurfacePanel } from '../../ui'
import type { StatusTone } from '../../ui'
import type { Ref } from 'vue'
import type { HabitSync } from './habits/habit-sync'
import type { ProjectTodosSync } from './project-todos-sync'
import { inboxProjectId, projectDisplayName } from './task-planning'

interface BookmarkSyncState {
    session?: number
    syncing: boolean
    error: string
    conflicts: number
    lastSynced: number
    retry: () => Promise<void>
}
interface NotesSyncState {
    status: Readonly<Ref<'local' | 'syncing' | 'synced' | 'offline' | 'conflict'>>
    conflict: Readonly<Ref<unknown>>
    lastSynced: Readonly<Ref<number>>
    message: Readonly<Ref<string>>
    sync: () => Promise<void>
}
const props = defineProps<{
    sync: ProjectTodosSync
    habits: HabitSync
    notes?: NotesSyncState
    bookmarks?: BookmarkSyncState
}>()
const emit = defineEmits<{ openNotesConflict: [] }>()
const headingId = useId()
const state = computed(() => props.sync.state.value)
const choosing = computed(() => props.sync.choosing.value)
const syncHeading = useTemplateRef<HTMLElement>('syncHeading')
const refreshing = ref(false)
const importOpen = ref(false)
const importBusy = ref(false)
const importError = ref('')

const habitOffline = computed(() => props.habits.state.value === 'offline')
const todosSyncing = computed(
    () =>
        props.sync.writing.value ||
        props.sync.uploading.value ||
        state.value.kind === 'checking' ||
        props.habits.state.value === 'checking' ||
        (!habitOffline.value && props.habits.dirty.value),
)
const notesStatus = computed(() => props.notes?.status.value)
const notesConflict = computed(() => !!props.notes?.conflict.value)
const syncing = computed(
    () => refreshing.value || todosSyncing.value || notesStatus.value === 'syncing' || !!props.bookmarks?.syncing,
)
const lastSynced = computed(() =>
    Math.max(
        props.sync.lastSynced.value,
        props.habits.lastSynced.value,
        props.notes?.lastSynced.value ?? 0,
        props.bookmarks?.lastSynced ?? 0,
    ),
)
type SyncStatus = 'conflict' | 'syncing' | 'failed' | 'synced' | 'waiting'
const syncTones: Record<SyncStatus, StatusTone> = {
    conflict: 'warning',
    syncing: 'pending',
    failed: 'warning',
    synced: 'success',
    waiting: 'neutral',
}
interface SyncRow {
    id: string
    name: string
    status: SyncStatus
    detail?: string
}
const rows = computed(() => {
    const project = state.value
    const todos =
        project.kind === 'conflict'
            ? 'conflict'
            : ['offline', 'capacity', 'error'].includes(project.kind) || habitOffline.value
              ? 'failed'
              : todosSyncing.value
                ? 'syncing'
                : project.kind === 'ready' && props.habits.state.value === 'ready'
                  ? 'synced'
                  : 'waiting'
    const list: SyncRow[] = [{ id: 'todos', name: t('syncSettings.tasksAndHabits'), status: todos }]
    if (props.notes)
        list.push({
            id: 'notes',
            name: t('syncSettings.notes'),
            status: notesConflict.value
                ? 'conflict'
                : notesStatus.value === 'offline'
                  ? 'failed'
                  : notesStatus.value === 'syncing'
                    ? 'syncing'
                    : notesStatus.value === 'synced'
                      ? 'synced'
                      : 'waiting',
            detail:
                notesStatus.value === 'offline'
                    ? props.notes.message.value || t('syncSettings.notesFailed')
                    : undefined,
        })
    const bookmarks = props.bookmarks
    if (bookmarks)
        list.push({
            id: 'bookmarks',
            name: t('syncSettings.bookmarks'),
            status: bookmarks.conflicts
                ? 'conflict'
                : bookmarks.syncing
                  ? 'syncing'
                  : bookmarks.error
                    ? 'failed'
                    : bookmarks.lastSynced
                      ? 'synced'
                      : 'waiting',
            detail: bookmarks.conflicts
                ? t('syncSettings.bookmarkConflict')
                : bookmarks.syncing
                  ? undefined
                  : bookmarks.error || undefined,
        })
    return list
})
const issues = computed(() => {
    const messages: string[] = []
    const project = state.value
    if (project.kind === 'capacity') messages.push(t('syncSettings.capacity'))
    if (project.kind === 'offline') messages.push(t('syncSettings.offlineDetail', { error: project.message }))
    if (project.kind === 'error') messages.push(project.message)
    if (habitOffline.value) messages.push(props.habits.error.value || t('syncSettings.habitsFailed'))
    return messages
})
const status = computed<SyncStatus>(() => {
    if (rows.value.some((row) => row.status === 'conflict')) return 'conflict'
    if (syncing.value) return 'syncing'
    if (rows.value.some((row) => row.status === 'failed')) return 'failed'
    return rows.value.every((row) => row.status === 'synced') ? 'synced' : 'waiting'
})
const refreshLabel = computed(() =>
    state.value.kind === 'conflict'
        ? t('syncSettings.review')
        : rows.value.some((row) => row.status === 'failed')
          ? t('syncSettings.retry')
          : t('syncSettings.refresh'),
)

watch(props.habits.session, () => {
    importOpen.value = false
    importError.value = ''
    importBusy.value = false
    refreshing.value = false
})

async function refreshAll() {
    if (syncing.value || choosing.value) return
    const current = props.habits.session.value
    refreshing.value = true
    try {
        await Promise.all([
            props.sync.refresh(),
            props.habits.refresh(),
            notesConflict.value ? undefined : props.notes?.sync(),
            props.bookmarks?.retry(),
        ])
    } finally {
        if (props.habits.session.value === current) refreshing.value = false
    }
}

async function importLocal() {
    const current = props.habits.session.value
    if (!current || importBusy.value) return
    importBusy.value = true
    importError.value = ''
    try {
        await props.habits.importLocal()
        if (props.habits.session.value !== current) return
        importOpen.value = false
        await nextTick()
        syncHeading.value?.focus({ preventScroll: true })
    } catch (cause) {
        if (props.habits.session.value === current)
            importError.value = cause instanceof Error ? cause.message : t('syncSettings.importFailed')
    } finally {
        if (props.habits.session.value === current) importBusy.value = false
    }
}

function exportVersions() {
    const snapshot = state.value
    if (snapshot.kind !== 'conflict') return
    const data = {
        format: 'aye-project-todos-conflict',
        version: 1,
        exportedAt: new Date().toISOString(),
        local: { revision: snapshot.local.revision, projects: snapshot.local.projects },
        cloud: { revision: snapshot.cloud.revision, projects: snapshot.cloud.projects },
    }
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `aye-todos-${data.exportedAt.slice(0, 10)}.json`
    document.body.append(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const versions = computed(() => {
    const snapshot = state.value
    if (snapshot.kind !== 'conflict') return []
    return [
        {
            source: 'local' as const,
            name: t('syncSettings.localData'),
            effect: t('syncSettings.replaceCloud'),
            projects: snapshot.local.projects,
        },
        {
            source: 'cloud' as const,
            name: t('syncSettings.cloudData'),
            effect: t('syncSettings.replaceLocal'),
            projects: snapshot.cloud.projects,
        },
    ].map((version) => ({
        ...version,
        projectCount: version.projects.filter((project) => project.id !== inboxProjectId).length,
        tasks: version.projects.reduce((count, project) => count + project.tasks.length, 0),
    }))
})

function openImport() {
    importError.value = ''
    importOpen.value = true
}
</script>

<template>
    <section class="sync-settings" :aria-labelledby="headingId" tabindex="-1">
        <SurfacePanel variant="raised" class="sync-card">
            <header class="sync-card-header">
                <span class="sync-card-icon"><CloudIcon aria-hidden="true" /></span>
                <div class="sync-card-copy">
                    <h2 :id="headingId" ref="syncHeading" tabindex="-1">{{ t('syncSettings.heading') }}</h2>
                    <p>{{ t('syncSettings.description') }}</p>
                </div>
                <StatusBadge dot variant="raised" :tone="syncTones[status]" role="status">{{
                    t(`syncSettings.${status}`)
                }}</StatusBadge>
            </header>
            <ul class="sync-rows" :aria-label="t('syncSettings.statuses')">
                <li v-for="row in rows" :key="row.id">
                    <span>{{ row.name }}</span>
                    <span class="sync-row-state">{{ t(`syncSettings.${row.status}`) }}</span>
                    <Button
                        v-if="row.id === 'notes' && notesConflict"
                        size="sm"
                        variant="ghost"
                        aria-haspopup="dialog"
                        @click="emit('openNotesConflict')"
                        >{{ t('syncSettings.resolveNotes') }}</Button
                    >
                    <p v-if="row.detail" class="sync-row-detail">{{ row.detail }}</p>
                </li>
            </ul>
            <div v-if="issues.length && !refreshing" class="sync-issues" role="alert">
                <p v-for="issue in issues" :key="issue">{{ issue }}</p>
            </div>
            <footer class="sync-card-footer">
                <span v-if="lastSynced" class="sync-time">
                    {{ t('syncSettings.lastSynced') }}
                    <time :datetime="new Date(lastSynced).toISOString()">{{
                        formatDateTime(new Date(lastSynced).toISOString())
                    }}</time>
                </span>
                <Button
                    size="sm"
                    :loading="refreshing"
                    :disabled="choosing || (syncing && !refreshing)"
                    @click="refreshAll"
                    >{{ refreshLabel }}</Button
                >
            </footer>
            <div v-if="habits.guestCount.value" class="sync-import">
                <p>{{ t('syncSettings.localHabits', { count: habits.guestCount.value }, habits.guestCount.value) }}</p>
                <Button size="sm" variant="ghost" aria-haspopup="dialog" @click="openImport">{{
                    t('syncSettings.importHabits')
                }}</Button>
            </div>
        </SurfacePanel>

        <section v-if="state.kind === 'conflict'" class="sync-conflict" aria-labelledby="sync-conflict-heading">
            <header class="sync-conflict-header">
                <div>
                    <h3 id="sync-conflict-heading">{{ t('syncSettings.compare') }}</h3>
                    <p>{{ state.differentOwner ? t('syncSettings.otherAccount') : t('syncSettings.chooseVersion') }}</p>
                    <p>{{ t('syncSettings.exportNote') }}</p>
                </div>
                <Button size="sm" :disabled="choosing" @click="exportVersions">{{
                    t('syncSettings.exportLists')
                }}</Button>
            </header>
            <p v-if="state.message" class="sync-upload-issue" role="alert">{{ state.message }}</p>
            <div class="sync-choices">
                <SurfacePanel
                    v-for="version in versions"
                    :key="version.source"
                    as="section"
                    variant="raised"
                    class="sync-choice"
                    :aria-label="version.name"
                >
                    <h4>{{ version.name }}</h4>
                    <p>
                        {{ t('syncSettings.projectCount', { count: version.projectCount }, version.projectCount) }} ·
                        {{ t('syncSettings.taskCount', { count: version.tasks }, version.tasks) }}
                    </p>
                    <details v-if="version.projects.length">
                        <summary><ChevronRightIcon aria-hidden="true" />{{ t('syncSettings.showProjects') }}</summary>
                        <ul class="project-preview">
                            <li v-for="project in version.projects" :key="project.id">
                                <h5>
                                    {{ projectDisplayName(project)
                                    }}<span v-if="project.archived"> · {{ t('todos.archived') }}</span>
                                </h5>
                                <p v-if="project.description" class="task-description">{{ project.description }}</p>
                                <time v-if="project.dueDate" :datetime="project.dueDate">{{
                                    t('syncSettings.projectDue', { date: formatDateKey(project.dueDate) })
                                }}</time>
                                <ul v-if="project.tasks.length">
                                    <li v-for="task in project.tasks" :key="task.id">
                                        {{ task.title }} ·
                                        {{ task.completed ? t('todos.completed') : t('todos.pending') }}
                                        <time v-if="task.completedOn" :datetime="task.completedOn">
                                            ·
                                            {{
                                                t('todos.completedOn', { date: formatDateKey(task.completedOn) })
                                            }}</time
                                        >
                                        <time v-if="task.dueDate" :datetime="task.dueDate">
                                            · {{ formatDateKey(task.dueDate) }}</time
                                        >
                                        <p v-if="task.description" class="task-description">{{ task.description }}</p>
                                        <ul v-if="task.plan?.checklist.length">
                                            <li v-for="item in task.plan.checklist" :key="item.id">
                                                {{ item.title }} ·
                                                {{ item.completed ? t('todos.completed') : t('todos.pending') }}
                                            </li>
                                        </ul>
                                        <p v-if="task.plan?.link" class="task-description">{{ task.plan.link }}</p>
                                    </li>
                                </ul>
                            </li>
                        </ul>
                    </details>
                    <p>{{ version.effect }}</p>
                    <p v-if="version.source === 'local' && state.localUploadIssue" class="sync-upload-issue">
                        {{ state.localUploadIssue }}
                    </p>
                    <Button
                        variant="primary"
                        size="sm"
                        :disabled="choosing || (version.source === 'local' && !!state.localUploadIssue)"
                        @click="sync.choose(version.source)"
                        >{{ t('syncSettings.useVersion', { version: version.name }) }}</Button
                    >
                </SurfacePanel>
            </div>
        </section>

        <ConfirmDialog
            :close-label="t('common.closeDialog')"
            :cancel-label="t('common.cancel')"
            v-model:open="importOpen"
            :title="t('syncSettings.importHabits')"
            :confirm-label="t('syncSettings.confirmImport')"
            :description="t('syncSettings.importDescription')"
            :error="importError"
            :busy="importBusy"
            @confirm="importLocal"
        />
    </section>
</template>

<style scoped>
.sync-settings {
    display: grid;
    min-inline-size: 0;
    gap: 12px;
    scroll-margin-block-start: 12px;
}
.sync-choices {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr));
    gap: 12px;
}
.sync-card {
    display: grid;
    gap: 12px;
}
.sync-card-header {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px 12px;
}
.sync-card-copy {
    flex: 1 1 11rem;
    min-inline-size: 0;
}
.sync-card-icon {
    display: grid;
    flex: none;
    place-items: center;
    inline-size: 38px;
    block-size: 38px;
    border-radius: 10px;
    background: var(--zj-search-inset);
    box-shadow: var(--zj-field-shadow);
}
.sync-card-icon svg {
    inline-size: 23px;
    block-size: 23px;
}
.sync-card-copy h2 {
    margin: 0 0 2px;
    font-size: var(--zj-text-subtitle, 16px);
    font-weight: 400;
}
.sync-conflict-header h3,
.sync-choice h4 {
    margin: 0;
    font-size: var(--zj-text-section, 15px);
    font-weight: 400;
}
.sync-card p,
.sync-conflict p,
.sync-choice h5 {
    margin: 0;
    font-size: var(--zj-text-caption, 12px);
    line-height: 1.6;
    font-weight: 400;
    overflow-wrap: anywhere;
}
.sync-card p,
.sync-conflict-header p {
    color: var(--zj-heading-muted, #3b3d3b);
}
.sync-issues {
    display: grid;
    gap: 4px;
}
.sync-rows {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: var(--zj-text-caption, 12px);
}
.sync-rows li {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 8px;
    min-inline-size: 0;
}
.sync-row-state {
    color: var(--zj-muted);
}
.sync-rows button {
    margin-inline-start: auto;
}
.sync-rows .sync-row-detail {
    flex-basis: 100%;
    color: var(--zj-status-warning-ink);
}
.sync-issues p,
.sync-upload-issue {
    color: var(--zj-status-warning-ink);
}
.sync-card-footer,
.sync-import {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    padding-block-start: 10px;
    border-block-start: 1px solid var(--zj-border);
}
.sync-card-footer button,
.sync-import button {
    margin-inline-start: auto;
}
.sync-time {
    font-size: var(--zj-text-fine, 11px);
    color: var(--zj-muted);
}
.sync-conflict {
    display: grid;
    gap: 12px;
    padding-block-start: 14px;
    border-block-start: 1px solid var(--zj-border);
}
.sync-conflict-header {
    display: flex;
    align-items: end;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 16px;
}
.sync-conflict-header h3 {
    margin-block-end: 4px;
}
.sync-choice {
    display: flex;
    flex-direction: column;
    align-items: start;
    gap: 8px;
    min-inline-size: 0;
    overflow-wrap: anywhere;
}
.sync-choice details {
    max-inline-size: 100%;
}
.sync-choice summary {
    display: flex;
    align-items: center;
    gap: 3px;
    font-size: var(--zj-text-caption, 12px);
    cursor: pointer;
}
.sync-choice summary svg {
    inline-size: 13px;
    block-size: 13px;
    flex: none;
}
.sync-choice summary::-webkit-details-marker {
    display: none;
}
.sync-choice details[open] summary svg {
    rotate: 90deg;
}
.sync-choice button {
    margin-block-start: auto;
}
.project-preview {
    margin: 6px 0 0;
    max-block-size: 13rem;
    overflow: auto;
    padding-inline-start: 18px;
    font-size: var(--zj-text-caption, 12px);
}
.project-preview ul {
    padding-inline-start: 14px;
}
.project-preview li {
    margin-block-end: 4px;
}
.task-description {
    white-space: pre-wrap;
}
</style>
