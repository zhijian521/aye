<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useId, watch } from 'vue'
import { activeLocale, t } from '../../localization'
import {
    Button,
    Checkbox,
    Dialog,
    Disclosure,
    FileField,
    IconButton,
    InlineNotice,
    SectionHeader,
    SegmentedControl,
    SelectField,
    StatusBadge,
    SurfacePanel,
    Switch,
    TextField,
    ZhijianIcons,
} from '../../ui'
import { WorkspaceIcon } from '../../ui/icons'
import type { ProjectTodosSync } from './project-todos-sync'

const props = defineProps<{
    sync: ProjectTodosSync
    username?: string
    providerRevision?: number
    inspect: () => Promise<Counts & { historyBytes: number; version: number }>
    modulesInfo: {
        key: 'notes' | 'bookmarks' | 'habits' | 'reminders' | 'fantasy'
        error: string
        conflict: boolean
        conflictMessage?: string
        time: number
        syncing: boolean
        review?: () => void
        reviewLabel?: string
        reviewDialog?: boolean
        retry: () => Promise<unknown>
    }[]
}>()
const emit = defineEmits<{ openNotesConflict: [] }>()
const workspace = props.sync.workspace!
const space = workspace.current
type Counts = { tasks: number; archives: number }
type WorkspaceStats = Counts & {
    pending: number
    bytes: number
    modules: string[]
    downloaded: number
    success: string | null
    backups: { id: string; created: string }[]
    choices: { id: string; label: string }[]
}
const stats = ref<WorkspaceStats>()
const statsError = ref('')
const choices = computed(() =>
    (stats.value?.choices ?? []).map((item) => ({ value: item.id, label: item.label || t('todos.localSpace') })),
)
const error = ref('')
const busy = ref(false)
const preview = ref<Counts & { modules?: string[]; partial?: boolean }>()
const exportScope = ref<Record<string, boolean>>({
    todos: true,
    habits: true,
    reminders: true,
    bookmarks: true,
    notes: true,
    drafts: true,
})
const backup = shallowRef<unknown>()
const file = ref<File | null>(null)
const importing = ref(false)
const exporting = ref(false)
const fieldId = useId()

async function act(work: () => Promise<void>) {
    if (busy.value) return false
    busy.value = true
    error.value = ''
    try {
        await work()
        return true
    } catch (cause) {
        error.value = cause instanceof Error ? cause.message : t('todos.storageInvalid')
        return false
    } finally {
        busy.value = false
    }
}
let refreshId = 0
async function refresh() {
    const current = space.value
    if (!current) return
    const id = ++refreshId
    const valid = () => id === refreshId && space.value === current
    try {
        await props.sync.desktopBoard!.ready()
        if (!valid()) return
        const counts = await workspace.run<WorkspaceStats>('spaces', {}, current)
        if (!valid()) return
        stats.value = counts
        statsError.value = ''
    } catch (cause) {
        if (valid()) statsError.value = cause instanceof Error ? cause.message : t('todos.storageInvalid')
    }
}
const transfer = props.sync.transfer!
const conflict = transfer.conflict
const mergedTitle = ref('')
watch(
    () => conflict.value?.item.operation,
    () => {
        mergedTitle.value = String(conflict.value?.item.body.command.title ?? '')
    },
    { immediate: true },
)
const account = computed(() => {
    const owner = props.sync.session.value?.owner
    if (!owner || (space.value?.owner && space.value.owner !== owner)) return
    const [origin, user] = JSON.parse(owner) as [string, string]
    return { origin, user }
})
const cloud = ref<Awaited<ReturnType<typeof props.inspect>>>()
const checking = ref(false)
const checkError = ref('')
const syncExpanded = ref(false)
const enableFantasy = ref(false)
const backupExpanded = ref(false)
watch([account, space], () => {
    cloud.value = undefined
    checking.value = false
    checkError.value = ''
    enableFantasy.value = false
    syncExpanded.value = false
    backupExpanded.value = false
})
const recent = ref(false)
const modules = [
    ['todos', 'todos.scopeTodos', ZhijianIcons.ChecklistIcon],
    ['habits', 'todos.scopeHabits', ZhijianIcons.TargetIcon],
    ['reminders', 'reminders.title', ZhijianIcons.AlarmClockIcon],
    ['notes', 'todos.scopeNotes', ZhijianIcons.NotebookIcon],
    ['bookmarks', 'syncSettings.workbench', WorkspaceIcon],
    ['fantasy', 'nav.fantasy', ZhijianIcons.CoinsIcon],
] as const
const enabledCount = computed(() => modules.filter(([key]) => space.value?.settings[key]).length)
const syncRows = computed(() =>
    modules.map(([key, label, icon]) => {
        const info =
            account.value && space.value?.settings[key] && !space.value.settings.paused
                ? props.modulesInfo.find((entry) => entry.key === key)
                : undefined
        const issue = key === 'todos' ? transfer.failure.value : info?.conflict || info?.error
        return { key, label: t(label), icon, info, issue }
    }),
)
// Keep failures, conflicts and their actions accessible when the preferences are collapsed.
const visibleRows = computed(() => (syncExpanded.value ? syncRows.value : syncRows.value.filter((row) => row.issue)))
const syncing = computed(() => transfer.busy.value || syncRows.value.some((row) => row.info?.syncing))
const pendingSummary = computed(() => {
    const counts = stats.value
    if (!counts) return ''
    return [
        counts.pending ? t('todos.pendingCount', { pending: counts.pending }) : '',
        counts.downloaded ? t('todos.downloadCount', { downloaded: counts.downloaded }) : '',
    ]
        .filter(Boolean)
        .join(' · ')
})
const historyOptions = computed(() => [
    { value: 'recent', label: t('todos.threeMonths') },
    { value: 'all', label: t('todos.fullDownload') },
])
const retentionOptions = computed(() =>
    [5, 10].map((count) => ({
        value: String(count),
        label: t('todos.backupCount', { count }),
    })),
)
const incomplete = computed(
    () =>
        space.value?.owner &&
        stats.value &&
        (workspace.historyIncomplete.value || !stats.value.success || stats.value.downloaded > 0),
)
const available = computed(() =>
    modules
        .filter(([key]) => key === 'todos' || stats.value?.modules.includes(key))
        .map(([key, label]) => [key, key === 'bookmarks' ? 'todos.scopeBookmarks' : label] as const),
)
const selected = computed(() => available.value.filter(([key]) => exportScope.value[key]).map(([key]) => key))
const size = (bytes: number) => (bytes / (1024 * 1024)).toFixed(2)
const lastChecked = (time: number) =>
    t('todos.successAt', {
        time: new Date(time).toLocaleString(activeLocale.value, { dateStyle: 'medium', timeStyle: 'short' }),
    })
const canRebase = computed(
    () =>
        conflict.value?.current &&
        ['task.edit', 'project.edit', 'task.complete', 'project.archive'].includes(
            String(conflict.value.item.body.command.type),
        ),
)
const readable = (value: unknown) => JSON.stringify(value, null, 2)
async function preferences(fields: Record<string, boolean>) {
    const current = await workspace.ready()
    const settings = await workspace.run<Record<string, boolean>>(
        'preferences',
        { settings: { ...current.settings, ...fields } },
        current,
    )
    if ('recentOnly' in fields) workspace.historyIncomplete.value = true
    Object.assign(current.settings, settings)
    if (fields.fantasy) enableFantasy.value = false
    if (fields.automaticBackup) await workspace.run('maintain', {}, current)
    await refresh()
}
async function resolve(choice: 'local' | 'cloud') {
    const item = conflict.value?.item
    if (!item) return
    await workspace.run('resolve', {
        choice,
        operation: item.operation,
        title: choice === 'local' && item.body.command.title ? mergedTitle.value : undefined,
    })
    transfer.reset()
    await transfer.run(true)
    await refresh()
}
// 云端核对不占用本机操作，离开当前会话或空间后忽略迟到的结果和错误。
async function checkCloud<T>(work: () => Promise<T>, apply?: (value: T) => void | Promise<void>) {
    const target = account.value
    const current = space.value
    if (!target || !current || checking.value) return
    const valid = () => account.value === target && space.value === current
    checking.value = true
    checkError.value = ''
    try {
        const result = await work()
        if (valid()) await apply?.(result)
    } catch (cause) {
        if (valid()) checkError.value = cause instanceof Error ? cause.message : t('syncSettings.failedToSync')
    } finally {
        if (valid()) checking.value = false
    }
}
function compare() {
    return checkCloud(props.inspect, (value) => {
        if (value.version !== 1) throw new Error(t('todos.archiveUnavailable'))
        cloud.value = value
    })
}
function retryModule(retry?: () => Promise<unknown>) {
    // A successful retry removes its row from the collapsed view.
    if (!syncExpanded.value) document.getElementById(fieldId + '-sync-toggle')?.focus({ preventScroll: true })
    return retry ? checkCloud(retry) : checkCloud(() => transfer.run(true), refresh)
}
async function connect(copy: boolean) {
    const target = account.value
    const before = await props.sync.desktopBoard!.ready()
    if (!target || !cloud.value || before.owner) return
    const board = await workspace.run<{ revision: number }>('board', {}, before)
    await workspace.run('snapshot', {}, before)
    if (target !== account.value) throw new Error(t('todos.sessionChanged'))
    await workspace.select('account', target)
    const current = await props.sync.desktopBoard!.ready()
    if (copy) {
        await workspace.run('copyTasks', { source: before.id, revision: board.revision }, current)
        workspace.changed.value++
    }
    await preferences({ recentOnly: recent.value })
}
async function inspectSnapshot(id: string) {
    const data = await workspace.run('storedBackup', { id })
    const counts = await workspace.run<Counts>('inspectBackup', { file: data })
    importing.value = true
    await nextTick()
    backup.value = data
    preview.value = counts
}
watch([workspace.progress, workspace.changed], (_, __, cleanup) => {
    const timer = setTimeout(() => {
        void refresh()
    }, 350)
    cleanup(() => clearTimeout(timer))
})
watch(
    space,
    (current) => {
        error.value = ''
        statsError.value = ''
        stats.value = undefined
        importing.value = false
        exporting.value = false
        if (current) void refresh()
    },
    { immediate: true },
)

function changeSpace(id: string) {
    void act(async () => {
        await workspace.select('copy', { id })
    })
}
async function download() {
    const saved = await act(async () => {
        const data = await workspace.run(
            'export',
            {
                modules: selected.value,
                drafts: selected.value.includes('notes') && exportScope.value.drafts,
            },
            space.value,
        )
        const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }))
        const a = document.createElement('a')
        a.href = url
        a.download = 'aye-workspace-' + new Date().toISOString().slice(0, 10) + '.json'
        document.body.append(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
    })
    if (saved) exporting.value = false
}
watch(importing, () => {
    file.value = null
    preview.value = undefined
    backup.value = undefined
})
watch(file, (next) => {
    preview.value = undefined
    if (!next) return
    void act(async () => {
        const data: unknown = JSON.parse(await next.text())
        const counts = await workspace.run<Counts>('inspectBackup', { file: data })
        if (next === file.value) {
            backup.value = data
            preview.value = counts
        }
    })
})
function restore() {
    void act(async () => {
        const label = t('todos.restoredSpace') + ' · ' + new Date().toLocaleString()
        const id = await workspace.run<string>('restoreBackup', { label, file: backup.value })
        importing.value = false
        await workspace.select('copy', { id })
    })
}
</script>

<template>
    <SurfacePanel as="section" tabindex="-1" class="workspace-data" :aria-label="t('todos.dataSettings')">
        <SectionHeader :title="t('todos.dataSettings')">
            <template v-if="space" #badge>
                <StatusBadge dot :tone="space.owner && account ? 'success' : 'neutral'">
                    {{ t(space.owner ? (account ? 'todos.spaceAccount' : 'todos.spaceOffline') : 'todos.spaceLocal') }}
                </StatusBadge>
            </template>
            <template v-if="stats" #actions>
                <div class="totals">
                    <section :aria-label="t('todos.activeList')">
                        {{ t('todos.activeList') }} <span>{{ stats.tasks }}</span>
                    </section>
                    <section :aria-label="t('todos.archived')">
                        {{ t('todos.archived') }} <span>{{ stats.archives }}</span>
                    </section>
                    <section :aria-label="t('todos.localSize')">
                        {{ t('todos.localSize') }} <span>{{ size(stats.bytes) }} MB</span>
                    </section>
                </div>
            </template>
        </SectionHeader>
        <InlineNotice
            v-if="!importing && !exporting && (workspace.problem.value || error || statsError)"
            tone="warning"
            role="alert"
        >
            {{ workspace.problem.value || error || statsError }}
        </InlineNotice>

        <section v-if="space" class="workspace-section" :aria-label="t('todos.cloudSync')">
            <header class="summary">
                <span class="summary-icon"><ZhijianIcons.CloudIcon /></span>
                <div class="summary-copy">
                    <div class="summary-title">
                        <h3>{{ t('todos.cloudSync') }}</h3>
                        <template v-if="space.owner">
                            <StatusBadge v-if="space.settings.paused" dot tone="pending">{{
                                t('todos.syncPaused')
                            }}</StatusBadge>
                            <span v-else-if="syncing">{{ t('syncSettings.syncing') }}</span>
                            <span v-else-if="account">{{
                                t('todos.syncEnabled', { count: enabledCount, total: modules.length })
                            }}</span>
                        </template>
                    </div>
                    <p v-if="!space.owner">{{ t('todos.localHint') }}</p>
                    <p v-else-if="!account">{{ t('todos.loginAgain') }}</p>
                    <p v-if="account">
                        {{ t('todos.target', { username: username ?? account.user, origin: account.origin }) }}
                    </p>
                    <p v-if="space.owner && pendingSummary" class="pending">{{ pendingSummary }}</p>
                </div>
                <div v-if="space.owner" class="actions">
                    <Button
                        v-if="account || syncExpanded"
                        size="sm"
                        :disabled="busy"
                        :title="t('todos.pauseHint')"
                        @click="act(() => preferences({ paused: !space!.settings.paused }))"
                    >
                        {{ t(space.settings.paused ? 'todos.resumeSync' : 'todos.paused') }}
                    </Button>
                    <Button
                        :id="fieldId + '-sync-toggle'"
                        variant="ghost"
                        size="sm"
                        :aria-expanded="syncExpanded"
                        :aria-controls="fieldId + '-sync'"
                        @click="syncExpanded = !syncExpanded"
                    >
                        {{ t('todos.syncOptions') }}<ZhijianIcons.ChevronDownIcon class="zj-icon" />
                    </Button>
                </div>
                <Button v-else-if="account && !cloud" size="sm" :disabled="busy" :loading="checking" @click="compare">{{
                    t('todos.connectSpace')
                }}</Button>
            </header>

            <div v-if="space.owner" v-show="visibleRows.length" :id="fieldId + '-sync'" class="sync-options">
                <div class="module-grid">
                    <div v-for="{ key, label, icon, info } in visibleRows" :key="key" class="module-row">
                        <component :is="icon" class="zj-icon" />
                        <div class="row-copy">
                            <label v-if="syncExpanded" :for="fieldId + key">{{ label }}</label>
                            <span v-else>{{ label }}</span>
                            <template v-if="key === 'todos'">
                                <p v-if="transfer.failure.value" role="alert">{{ transfer.failure.value }}</p>
                                <p v-else-if="transfer.busy.value">{{ t('syncSettings.syncing') }}</p>
                                <p v-else-if="stats?.success">{{ lastChecked(Number(stats.success)) }}</p>
                            </template>
                            <template v-else-if="info">
                                <p v-if="info.conflict" role="alert">
                                    {{
                                        info.conflictMessage ||
                                        t(
                                            key === 'fantasy'
                                                ? 'fantasy.sync.conflict'
                                                : key === 'reminders'
                                                  ? 'reminders.conflict'
                                                  : 'syncSettings.conflict',
                                        )
                                    }}
                                </p>
                                <p v-else-if="info.error" role="alert">{{ info.error }}</p>
                                <p v-else-if="info.syncing">{{ t('syncSettings.syncing') }}</p>
                                <p v-else-if="info.time">{{ lastChecked(info.time) }}</p>
                                <p v-else>{{ t('syncSettings.waiting') }}</p>
                            </template>
                            <p v-if="syncExpanded && key === 'bookmarks'">{{ t('syncSettings.workbenchScope') }}</p>
                        </div>
                        <IconButton
                            v-if="key === 'todos'"
                            size="sm"
                            :icon="ZhijianIcons.RefreshIcon"
                            :label="t('todos.retrySync')"
                            :title="t('todos.retrySync')"
                            :disabled="
                                busy ||
                                checking ||
                                !account ||
                                transfer.busy.value ||
                                space.settings.paused ||
                                !space.settings.todos
                            "
                            @click="retryModule()"
                        />
                        <Button
                            v-else-if="key === 'notes' && info?.conflict"
                            size="sm"
                            @click="emit('openNotesConflict')"
                            >{{ t('sync.reviewNotes') }}</Button
                        >
                        <Button
                            v-else-if="info?.review"
                            size="sm"
                            :disabled="busy || checking"
                            :aria-haspopup="info.reviewDialog === false ? undefined : 'dialog'"
                            @click="info.review"
                            >{{ info.reviewLabel ?? t('fantasy.sync.manage') }}</Button
                        >
                        <IconButton
                            v-else-if="info && !info.conflict"
                            size="sm"
                            :icon="ZhijianIcons.RefreshIcon"
                            :label="t(info.error ? 'syncSettings.retry' : 'syncSettings.refresh') + ' · ' + label"
                            :title="t(info.error ? 'syncSettings.retry' : 'syncSettings.refresh')"
                            :disabled="busy || checking || info.syncing"
                            @click="retryModule(info.retry)"
                        />
                        <Switch
                            v-if="syncExpanded"
                            :id="fieldId + key"
                            hide-label
                            :label="label"
                            :aria-label="label"
                            :disabled="busy || space.settings.paused || (key === 'fantasy' && !account)"
                            :model-value="!!space.settings[key] || (key === 'fantasy' && enableFantasy)"
                            @update:model-value="
                                (value) =>
                                    key === 'fantasy' && value
                                        ? (enableFantasy = true)
                                        : act(() => preferences({ [key]: value }))
                            "
                        />
                    </div>
                </div>
                <template v-if="syncExpanded">
                    <p v-if="space.settings.paused">{{ t('todos.pauseHint') }}</p>
                    <div class="setting-row">
                        <div class="actions">
                            <span>{{ t('todos.historyRange') }}</span>
                            <SegmentedControl
                                :label="t('todos.historyRange')"
                                :options="historyOptions"
                                :disabled="busy || !account"
                                :model-value="space.settings.recentOnly ? 'recent' : 'all'"
                                @update:model-value="
                                    (value) => act(() => preferences({ recentOnly: value === 'recent' }))
                                "
                            />
                        </div>
                        <Button
                            v-if="account"
                            size="sm"
                            variant="outline"
                            :disabled="busy || checking"
                            @click="compare"
                        >
                            {{ t('todos.compareAgain') }}
                        </Button>
                    </div>
                    <p v-if="space.settings.recentOnly">{{ t('todos.historyKept') }}</p>
                </template>
            </div>
            <SelectField
                v-else-if="choices.length > 1"
                :label="t('todos.activeSpace')"
                :options="choices"
                :model-value="space.id"
                :disabled="busy"
                @update:model-value="changeSpace"
            />
            <InlineNotice v-if="checkError" tone="warning" role="alert">{{ checkError }}</InlineNotice>
            <InlineNotice v-else-if="cloud && (!space.owner || syncExpanded)" role="status">
                {{
                    t('todos.compare', { tasks: cloud.tasks, archives: cloud.archives, size: size(cloud.historyBytes) })
                }}
            </InlineNotice>
            <template v-if="!space.owner && account && cloud">
                <p>{{ t('todos.copyHint') }}</p>
                <Checkbox v-model="recent" :label="t('todos.recent')" />
                <div class="actions">
                    <Button :disabled="busy" @click="act(() => connect(false))">{{ t('todos.accountSpace') }}</Button>
                    <Button v-if="stats?.tasks" :disabled="busy" @click="act(() => connect(true))">{{
                        t('todos.copyActive')
                    }}</Button>
                </div>
            </template>
            <div v-if="space.owner && conflict" class="versions">
                <p>{{ t('todos.conflictsHint') }}</p>
                <details
                    v-for="[label, data] in [
                        [t('todos.localVersion'), conflict.item.body.command],
                        [t('todos.cloudVersion'), conflict.current],
                        [t('todos.commonVersion'), conflict.item.body.base],
                    ]"
                    :key="String(label)"
                >
                    <summary>{{ label }}</summary>
                    <pre>{{ readable(data) }}</pre>
                </details>
                <TextField
                    v-if="canRebase && conflict.item.body.command.title"
                    v-model="mergedTitle"
                    :label="t('todos.mergeTitle')"
                    :maxlength="80"
                />
                <div class="actions">
                    <Button :disabled="busy" @click="act(() => resolve('cloud'))">{{ t('todos.useCloud') }}</Button>
                    <Button v-if="canRebase" :disabled="busy" @click="act(() => resolve('local'))">{{
                        t('todos.useLocal')
                    }}</Button>
                </div>
            </div>
        </section>

        <section v-if="space" class="workspace-section" :aria-label="t('todos.localBackup')">
            <header class="summary">
                <span class="summary-icon"><ZhijianIcons.ArchiveIcon /></span>
                <div class="summary-copy">
                    <h3>{{ t('todos.localBackup') }}</h3>
                    <div class="backup-state">
                        <span>{{ t(space.settings.automaticBackup ? 'todos.autoBackup' : 'todos.manualBackup') }}</span>
                        <span v-if="stats" role="region" :aria-label="t('todos.historyBackups')"
                            >{{ t('todos.historyBackups') }} {{ stats.backups.length }}</span
                        >
                    </div>
                    <p v-if="incomplete" class="pending">{{ t('todos.partialBackup') }}</p>
                </div>
                <div class="actions">
                    <Button
                        size="sm"
                        variant="primary"
                        :disabled="!stats || busy"
                        @click="
                            act(async () => {
                                await workspace.run('snapshot')
                                await refresh()
                            })
                        "
                    >
                        {{ t('todos.createBackup') }}
                    </Button>
                    <Button
                        size="sm"
                        variant="ghost"
                        :aria-expanded="backupExpanded"
                        :aria-controls="fieldId + '-backup'"
                        @click="backupExpanded = !backupExpanded"
                    >
                        {{ t('todos.backupOptions') }}<ZhijianIcons.ChevronDownIcon class="zj-icon" />
                    </Button>
                </div>
            </header>
            <div v-show="backupExpanded" :id="fieldId + '-backup'" class="backup-options">
                <div class="setting-row">
                    <Switch
                        :model-value="!!space.settings.automaticBackup"
                        :disabled="busy"
                        :label="t('todos.autoBackup')"
                        @update:model-value="(value) => act(() => preferences({ automaticBackup: value }))"
                    />
                    <div class="actions">
                        <span>{{ t('todos.retention') }}</span>
                        <SegmentedControl
                            :label="t('todos.retention')"
                            :options="retentionOptions"
                            :disabled="busy"
                            :model-value="space.settings.tenBackups ? '10' : '5'"
                            @update:model-value="(value) => act(() => preferences({ tenBackups: value === '10' }))"
                        />
                    </div>
                </div>
                <div class="setting-row">
                    <Disclosure v-if="stats?.backups.length" :summary="t('todos.viewBackups')">
                        <div class="actions">
                            <Button
                                v-for="item in stats.backups"
                                :key="item.id"
                                size="sm"
                                :disabled="busy"
                                @click="act(() => inspectSnapshot(item.id))"
                                >{{ new Date(item.created).toLocaleString(activeLocale) }}</Button
                            >
                        </div>
                    </Disclosure>
                    <p v-else>{{ t('todos.noBackups') }}</p>
                    <div class="actions">
                        <Button size="sm" :disabled="!stats || busy" @click="exporting = true">
                            <template #icon><ZhijianIcons.DownloadIcon class="zj-icon" /></template>
                            {{ t('todos.backup') }}
                        </Button>
                        <Button size="sm" :disabled="!stats || busy" @click="importing = true">
                            <template #icon><ZhijianIcons.UploadIcon class="zj-icon" /></template>
                            {{ t('todos.restoreBackup') }}
                        </Button>
                    </div>
                </div>
            </div>
        </section>
        <footer class="workspace-footer">
            <Disclosure :summary="t('todos.dataScope')">
                <p>{{ t('todos.tenBackups') }}</p>
                <p>{{ t('todos.backupRange') }}</p>
                <p>{{ t('todos.otherModules') }}</p>
                <p v-if="providerRevision !== undefined">
                    {{ t('todos.providerRevision', { revision: providerRevision }) }}
                </p>
            </Disclosure>
            <div v-if="space?.owner" class="actions">
                <p v-if="account">{{ t('todos.keepOffline') }}</p>
                <Button
                    size="sm"
                    variant="ghost"
                    :disabled="busy"
                    @click="
                        act(async () => {
                            await workspace.select('local')
                        })
                    "
                >
                    {{ t('todos.accountOffline') }}
                </Button>
            </div>
        </footer>

        <Dialog
            v-model:open="enableFantasy"
            :title="t('fantasy.sync.title')"
            :description="t('fantasy.sync.description', { user: '@' + username })"
            :close-label="t('common.closeDialog')"
            :dismissible="!busy"
        >
            <InlineNotice v-if="error" tone="danger" role="alert">{{ error }}</InlineNotice>
            <template #footer>
                <div class="actions">
                    <Button :disabled="busy" @click="enableFantasy = false">{{ t('common.cancel') }}</Button>
                    <Button
                        variant="primary"
                        :disabled="!account"
                        :loading="busy"
                        @click="act(() => preferences({ fantasy: true }))"
                        >{{ t('fantasy.sync.enable') }}</Button
                    >
                </div>
            </template>
        </Dialog>
        <Dialog
            v-model:open="exporting"
            :title="t('todos.backup')"
            :description="t('todos.exportScope')"
            :close-label="t('common.closeDialog')"
            :dismissible="!busy"
        >
            <div class="dialog-content">
                <div class="export-options">
                    <div v-for="[key, label] in available" :key="key">
                        <Checkbox
                            :model-value="!!exportScope[key]"
                            :label="t(label)"
                            :disabled="busy"
                            @update:model-value="(value) => (exportScope[key] = value)"
                        />
                        <div v-if="key === 'notes' && exportScope.notes" class="draft-option">
                            <Checkbox
                                v-model="exportScope.drafts"
                                size="sm"
                                :disabled="busy"
                                :label="t('todos.exportDrafts')"
                            />
                        </div>
                    </div>
                </div>
                <p>{{ t('todos.backupRange') }}</p>
                <InlineNotice v-if="exportScope.todos && incomplete" tone="warning">{{
                    t('todos.partialBackup')
                }}</InlineNotice>
                <InlineNotice v-if="error" role="alert" tone="warning">{{ error }}</InlineNotice>
            </div>
            <template #footer>
                <div class="actions dialog-actions">
                    <Button variant="ghost" :disabled="busy" @click="exporting = false">{{
                        t('common.cancel')
                    }}</Button>
                    <Button variant="primary" :disabled="busy || !selected.length" @click="download">{{
                        t('todos.backup')
                    }}</Button>
                </div>
            </template>
        </Dialog>
        <Dialog
            v-model:open="importing"
            :title="t('todos.restoreBackup')"
            :description="t('todos.backupHint')"
            :close-label="t('common.closeDialog')"
        >
            <div class="dialog-content">
                <FileField
                    v-model="file"
                    :label="t('common.chooseFile')"
                    :choose-label="t('common.chooseFile')"
                    :empty-label="t('common.noFile')"
                    accept=".json"
                    :disabled="busy"
                />
                <p v-if="preview">{{ t('todos.dataCounts', { tasks: preview.tasks, archives: preview.archives }) }}</p>
                <p v-if="preview?.partial">{{ t('todos.partialBackup') }}</p>
                <p v-if="preview?.modules?.length">
                    {{
                        modules
                            .filter(([key]) => preview?.modules?.includes(key))
                            .map(([, label]) => t(label))
                            .join(' · ')
                    }}
                </p>
                <InlineNotice v-if="error" role="alert" tone="warning">{{ error }}</InlineNotice>
            </div>
            <template #footer>
                <div class="actions dialog-actions">
                    <Button variant="primary" :disabled="!preview || busy" @click="restore">{{
                        t('todos.restoreCopy')
                    }}</Button>
                </div>
            </template>
        </Dialog>
    </SurfacePanel>
</template>

<style scoped>
.workspace-data {
    container-type: inline-size;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--zj-space-md);
    font-size: var(--zj-text-control);
    overflow-wrap: anywhere;
}
p,
.totals,
.summary-title,
.backup-state,
.workspace-footer {
    margin: 0;
    font-size: var(--zj-text-caption);
    color: var(--zj-ui-muted);
    line-height: 1.5;
}
.totals,
.backup-state,
.summary-title,
.actions,
.setting-row,
.workspace-footer {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px var(--zj-space-sm);
}
.totals,
.backup-state,
.row-copy p {
    font-variant-numeric: tabular-nums;
}
.totals {
    gap: 4px 0;
}
.totals section + section {
    margin-inline-start: 14px;
    padding-inline-start: 14px;
    border-inline-start: 1px solid var(--zj-border);
}
.totals span {
    color: var(--zj-ink);
    font-size: var(--zj-text-body);
    margin-inline-start: 3px;
}
.workspace-section,
.versions,
.workspace-footer {
    border-block-start: 1px solid var(--zj-border);
    padding-block-start: var(--zj-space-md);
}
.workspace-section,
.versions {
    display: grid;
    gap: var(--zj-space-sm);
    min-inline-size: 0;
}
.summary,
.module-row {
    display: flex;
    align-items: center;
    min-inline-size: 0;
    gap: var(--zj-space-md);
}
.summary {
    flex-wrap: wrap;
}
.summary-icon {
    display: grid;
    place-items: center;
    flex: none;
    inline-size: 36px;
    block-size: 36px;
    border-radius: var(--zj-radius);
    color: var(--zj-button-primary-surface);
    background: var(--zj-search-inset);
    box-shadow: var(--zj-field-shadow);
}
.summary-icon svg {
    inline-size: 21px;
    block-size: 21px;
}
.summary-copy {
    display: grid;
    gap: 2px;
    flex: 1 1 12rem;
    min-inline-size: 0;
}
.summary h3 {
    margin: 0;
    font-size: var(--zj-text-section);
    font-weight: 400;
    line-height: 1.4;
    color: var(--zj-ink);
}
.summary > .actions,
.summary > .zj-button {
    margin-inline-start: auto;
}
.summary [aria-expanded='true'] .zj-icon {
    rotate: 180deg;
}
.backup-state > span + span {
    border-inline-start: 1px solid var(--zj-border);
    padding-inline-start: var(--zj-space-sm);
}
.pending,
.module-row [role='alert'] {
    color: var(--zj-status-warning-ink);
}
.sync-options,
.backup-options {
    display: grid;
    gap: var(--zj-space-sm);
    padding: var(--zj-space-sm) var(--zj-space-md);
    border-radius: var(--zj-radius);
    background: var(--zj-panel-quiet-background);
}
.module-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: var(--zj-space-xl);
}
.module-row {
    gap: var(--zj-space-sm);
    min-block-size: 44px;
    padding-block: 6px;
}
.row-copy {
    flex: 1;
    min-inline-size: 0;
}
.row-copy label {
    cursor: pointer;
}
.module-row > .zj-icon {
    color: var(--zj-ui-muted);
    inline-size: 17px;
    block-size: 17px;
    flex: none;
}
.setting-row,
.workspace-footer {
    justify-content: space-between;
}
.setting-row {
    min-block-size: 36px;
    gap: var(--zj-space-sm);
}
.setting-row:not(:first-child) {
    padding-block-start: var(--zj-space-sm);
    border-block-start: 1px solid var(--zj-border);
}
.workspace-footer > .actions {
    margin-inline-start: auto;
    justify-content: flex-end;
}
.workspace-footer details[open] {
    flex-basis: 100%;
}
.export-options {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(180px, 100%), 1fr));
    gap: 14px;
}
.draft-option {
    margin: 6px 0 0 25px;
    color: var(--zj-ui-muted);
}
.dialog-content {
    display: grid;
    gap: 14px;
}
.dialog-actions {
    justify-content: flex-end;
}
pre {
    white-space: pre-wrap;
    max-height: 12rem;
    overflow: auto;
}
@container (max-width: 620px) {
    .module-grid {
        grid-template-columns: minmax(0, 1fr);
    }
    .workspace-data :deep(.section-actions) {
        margin-inline-start: 0;
    }
    .totals section + section {
        margin-inline-start: 8px;
        padding-inline-start: 8px;
    }
    .summary {
        gap: var(--zj-space-sm);
    }
    .summary-copy {
        flex-basis: 10rem;
    }
    .workspace-footer > .actions {
        display: contents;
    }
    .workspace-footer .actions p {
        order: 1;
        flex-basis: 100%;
    }
}
</style>
