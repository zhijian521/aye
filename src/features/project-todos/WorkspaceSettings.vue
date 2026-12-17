<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { t } from '../../localization'
import { Button, Checkbox, TextField, Dialog, FileField, InlineNotice, SelectField, SurfacePanel } from '../../ui'
import type { ProjectTodosSync } from './project-todos-sync'

const props = defineProps<{
  sync: ProjectTodosSync
  username?: string
  providerRevision?: number
  inspect: () => Promise<Counts & { historyBytes: number; version: number }>
  modulesInfo: { key: 'notes' | 'bookmarks' | 'habits'; error: string; conflict: boolean; time: number; syncing: boolean; retry: () => Promise<unknown> }[]
}>()
const emit = defineEmits<{ openNotesConflict: [] }>()
const workspace = props.sync.workspace!
const space = workspace.current
type Counts = { tasks: number; archives: number }
const stats = ref<Counts & { pending: number; bytes: number; modules: string[]; downloaded: number; success: string | null; backups: { id: string; created: string }[]; choices: { id: string; label: string }[] }>()
const choices = computed(() => (stats.value?.choices ?? []).map(item => ({ value: item.id, label: item.label || t('todos.localSpace') })))
const error = ref('')
const busy = ref(false)
const preview = ref<Counts & { modules?: string[]; partial?: boolean }>()
const exportScope = ref<Record<string, boolean>>({ todos: true, habits: true, bookmarks: true, notes: true, drafts: true })
const backup = shallowRef<unknown>()
const file = ref<File | null>(null)
const importing = ref(false)
const legacyCount = ref<number | null>(null)
async function recoverLegacy() {
  const current = await workspace.ready()
  const id = await workspace.run<string>('legacyCopy', { label: t('todos.recoveredBoard') }, current)
  await workspace.select('copy', { id })
  await refresh()
}

async function act(work: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try { await work() }
  catch (cause) { error.value = cause instanceof Error ? cause.message : t('todos.storageInvalid') }
  finally { busy.value = false }
}
async function refresh() {
  const current = await props.sync.desktopBoard!.ready()
  stats.value = await workspace.run('spaces', {}, current)
  legacyCount.value = null
  if (current.owner) legacyCount.value = await workspace.run<number | null>('legacyCount', {}, current)
}
const transfer = props.sync.transfer!
const conflict = transfer.conflict
const mergedTitle = ref('')
watch(conflict, value => { mergedTitle.value = String(value?.item.body.command.title ?? '') })
const account = computed(() => {
  const owner = props.sync.session.value?.owner
  if (!owner) return
  const [origin, user] = JSON.parse(owner) as [string, string]
  return { origin, user }
})
const cloud = ref<Awaited<ReturnType<typeof props.inspect>>>()
const recent = ref(false)
const modules = [['todos', 'todos.scopeTodos'], ['habits', 'todos.scopeHabits'], ['notes', 'todos.scopeNotes'], ['bookmarks', 'todos.scopeBookmarks']] as const
const available = computed(() => modules.filter(([key]) => key === 'todos' || stats.value?.modules.includes(key)))
const selected = computed(() => available.value.filter(([key]) => exportScope.value[key]).map(([key]) => key))
const size = (bytes: number) => (bytes / (1024 * 1024)).toFixed(2)
const canRebase = computed(() => conflict.value?.current && ['task.edit', 'project.edit', 'project.rename', 'task.complete', 'project.archive'].includes(String(conflict.value.item.body.command.type)))
const readable = (value: unknown) => JSON.stringify(value, null, 2)
async function preferences(fields: Record<string, boolean>) {
  const current = await workspace.ready()
  const settings = await workspace.run<Record<string, boolean>>('preferences', { settings: { ...current.settings, ...fields } }, current)
  if ('recentOnly' in fields) workspace.historyIncomplete.value = true
  Object.assign(current.settings, settings)
  if (fields.automaticBackup) await workspace.run('maintain', {}, current)
  await refresh()
}
async function resolve(choice: 'local' | 'cloud') {
  const item = conflict.value?.item
  if (!item) return
  await workspace.run('resolve', { choice, operation: item.operation, title: choice === 'local' && item.body.command.title ? mergedTitle.value : undefined })
  transfer.reset()
  await transfer.run(true)
  await refresh()
}
async function compare() {
  const target = account.value
  const value = await props.inspect()
  if (value.version !== 1) throw new Error(t('todos.archiveUnavailable'))
  if (account.value === target) cloud.value = value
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
  await preferences({ todos: true, paused: false, recentOnly: recent.value })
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
  const timer = setTimeout(() => { if (!busy.value && space.value) void act(refresh) }, 350)
  cleanup(() => clearTimeout(timer))
})
watch(space, current => {
  cloud.value = undefined
  legacyCount.value = null
  error.value = ''
  stats.value = undefined
  importing.value = false
  if (current && !busy.value) void act(refresh)
}, { immediate: true })

function changeSpace(id: string) {
  void act(async () => {
    await workspace.select('copy', { id })
    await refresh()
  })
}
function download() {
  void act(async () => {
    const data = await workspace.run('export', { modules: selected.value, drafts: exportScope.value.drafts })
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'aye-workspace-' + new Date().toISOString().slice(0, 10) + '.json'
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  })
}
watch(importing, () => { file.value = null; preview.value = undefined; backup.value = undefined })
watch(file, next => {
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
    await refresh()
  })
}
</script>

<template>
  <SurfacePanel as="section" tabindex="-1" class="workspace-data" :aria-label="t('todos.dataSettings')">
    <h2>{{ t('todos.dataSettings') }}</h2>
    <SelectField v-if="space && choices.length && !space.owner" :label="t('todos.activeSpace')" :options="choices"
      :model-value="space.id" :disabled="busy" @update:model-value="changeSpace" />
    <p v-if="stats">{{ t('todos.dataCounts', { tasks: stats.tasks, archives: stats.archives }) }}</p>
    <InlineNotice v-if="!importing && (workspace.problem.value || error)" tone="warning" role="alert">{{ workspace.problem.value || error }}</InlineNotice>
    <p v-if="stats">{{ t('todos.reserved', { size: size(stats.bytes), copies: stats.backups.length }) }}</p>
    <p v-if="account">{{ t('todos.target', { username: username ?? account.user, origin: account.origin }) }}</p>
    <template v-if="space?.owner">
      <InlineNotice v-if="!account" tone="warning">{{ t('todos.loginAgain') }}</InlineNotice>
      <Checkbox :model-value="!!space.settings.paused" :label="t('todos.paused')" :disabled="busy"
        @update:model-value="value => act(() => preferences({ paused: value }))" />
      <div class="actions">
        <Checkbox v-for="[key, label] in modules" :key="key" :label="t(label)" :disabled="busy || space.settings.paused"
          :model-value="!!space.settings[key]" @update:model-value="value => act(() => preferences({ [key]: value }))" />
      </div>
      <div v-if="account && !space.settings.paused" class="module-status">
        <template v-for="entry in modulesInfo" :key="entry.key">
          <div v-if="space.settings[entry.key]" class="actions">
            <span>{{ t(modules.find(([key]) => key === entry.key)![1]) }}</span>
            <span v-if="entry.conflict">{{ t(entry.key === 'bookmarks' ? 'syncSettings.bookmarkConflict' : 'syncSettings.conflict') }}</span>
            <span v-else-if="entry.error" role="alert">{{ entry.error }}</span>
            <span v-else-if="entry.syncing">{{ t('syncSettings.syncing') }}</span>
            <span v-else-if="entry.time">{{ t('todos.successAt', { time: new Date(entry.time).toLocaleString() }) }}</span>
            <span v-else>{{ t('syncSettings.waiting') }}</span>
            <Button v-if="entry.key === 'notes' && entry.conflict" size="sm" @click="emit('openNotesConflict')">{{ t('sync.reviewNotes') }}</Button>
            <Button v-else-if="!entry.conflict" size="sm" :disabled="busy || entry.syncing" @click="act(async () => { await entry.retry() })">{{ t(entry.error ? 'syncSettings.retry' : 'syncSettings.refresh') }}</Button>
          </div>
        </template>
      </div>
      <p v-if="cloud">{{ t('todos.compare', { tasks: cloud.tasks, archives: cloud.archives, size: size(cloud.historyBytes) }) }}</p>
      <p v-if="stats">{{ t('todos.pendingCount', { pending: stats.pending, downloaded: stats.downloaded }) }}</p>
      <p v-if="stats?.success">{{ t('todos.successAt', { time: new Date(Number(stats.success)).toLocaleString() }) }}</p>
      <InlineNotice v-if="transfer.failure.value" tone="warning" role="alert">{{ transfer.failure.value }}</InlineNotice>
      <div v-if="conflict" class="versions">
        <p>{{ t('todos.conflictsHint') }}</p>
        <details v-for="[label, data] in [[t('todos.localVersion'), conflict.item.body.command], [t('todos.cloudVersion'), conflict.current], [t('todos.commonVersion'), conflict.item.body.base]]" :key="String(label)">
          <summary>{{ label }}</summary><pre>{{ readable(data) }}</pre>
        </details>
        <TextField v-if="canRebase && conflict.item.body.command.title" v-model="mergedTitle" :label="t('todos.mergeTitle')" :maxlength="80" />
        <div class="actions">
          <Button :disabled="busy" @click="act(() => resolve('cloud'))">{{ t('todos.useCloud') }}</Button>
          <Button v-if="canRebase" :disabled="busy" @click="act(() => resolve('local'))">{{ t('todos.useLocal') }}</Button>
        </div>
      </div>
      <div class="actions">
        <Button :disabled="!!busy || !account || transfer.busy.value || space.settings.paused || !space.settings.todos" @click="act(async () => { await transfer.run(true); await refresh() })">{{ t('todos.retrySync') }}</Button>
        <Button :disabled="busy" @click="act(() => preferences({ recentOnly: !space!.settings.recentOnly }))">{{ t(space.settings.recentOnly ? 'todos.fullDownload' : 'todos.recent') }}</Button>
        <Button v-if="account" :disabled="busy" @click="act(compare)">{{ t('todos.compareAgain') }}</Button>
        <Button :disabled="busy" @click="act(async () => { await workspace.select('local'); await refresh() })">{{ t('todos.accountOffline') }}</Button>
      </div>
    </template>
    <template v-else-if="space">
      <p>{{ t('todos.localHint') }}</p>
      <div v-if="account && !cloud" class="actions"><Button :disabled="busy" @click="act(compare)">{{ t('todos.connectSpace') }}</Button></div>
      <template v-if="account && cloud">
        <p>{{ t('todos.compare', { tasks: cloud.tasks, archives: cloud.archives, size: size(cloud.historyBytes) }) }}</p>
        <p>{{ t('todos.copyHint') }}</p>
        <Checkbox v-model="recent" :label="t('todos.recent')" />
        <div class="actions">
          <Button :disabled="busy" @click="act(() => connect(false))">{{ t('todos.accountSpace') }}</Button>
          <Button v-if="stats?.tasks" :disabled="busy" @click="act(() => connect(true))">{{ t('todos.copyActive') }}</Button>
        </div>
      </template>
    </template>
    <p>{{ t('todos.otherModules') }}</p>
    <p v-if="providerRevision !== undefined">{{ t('todos.providerRevision', { revision: providerRevision }) }}</p>
    <p>{{ t('todos.backupRange') }}</p>
    <fieldset v-if="stats" class="actions">
      <legend>{{ t('todos.exportScope') }}</legend>
      <Checkbox v-for="[key, label] in available" :key="key" :model-value="!!exportScope[key]" :label="t(label)" @update:model-value="v => exportScope[key] = v" />
      <Checkbox v-if="stats.modules.includes('notes') && exportScope.notes" v-model="exportScope.drafts" :label="t('todos.exportDrafts')" />
    </fieldset>
    <p v-if="space?.owner && exportScope.todos && (workspace.historyIncomplete.value || !stats?.success || stats.downloaded)">{{ t('todos.partialBackup') }}</p>
    <Checkbox v-if="space" :model-value="!!space.settings.automaticBackup" :disabled="busy" :label="t('todos.autoBackup')" @update:model-value="value => act(() => preferences({ automaticBackup: value }))" />
    <Checkbox v-if="space" :model-value="!!space.settings.tenBackups" :disabled="busy" :label="t('todos.tenBackups')" @update:model-value="value => act(() => preferences({ tenBackups: value }))" />
    <div v-if="stats?.backups.length" class="actions">
      <p>{{ t('todos.historyBackups') }}</p>
      <Button v-for="item in stats.backups" :key="item.id" size="sm" :disabled="busy" @click="act(() => inspectSnapshot(item.id))">{{ new Date(item.created).toLocaleString() }}</Button>
    </div>
    <InlineNotice v-if="legacyCount != null" tone="warning">{{ t('todos.oldBoard', { count: legacyCount }) }}
      <template #actions><Button size="sm" :disabled="busy" @click="act(recoverLegacy)">{{ t('todos.restoreCopy') }}</Button></template>
    </InlineNotice>
    <div class="actions">
      <Button :disabled="!stats || busy" @click="act(async () => { await workspace.run('snapshot'); await refresh() })">{{ t('todos.createBackup') }}</Button>
      <Button :disabled="!stats || busy || !selected.length" @click="download">{{ t('todos.backup') }}</Button>
      <Button :disabled="busy || !stats" @click="importing = true">{{ t('todos.restoreBackup') }}</Button>
    </div>
    <Dialog v-model:open="importing" :title="t('todos.restoreBackup')" :close-label="t('common.closeDialog')">
      <p>{{ t('todos.backupHint') }}</p>
      <FileField v-model="file" :label="t('common.chooseFile')" :choose-label="t('common.chooseFile')" :empty-label="t('common.noFile')" accept=".json" :disabled="busy" />
      <p v-if="preview">{{ t('todos.dataCounts', { tasks: preview.tasks, archives: preview.archives }) }}</p>
      <p v-if="preview?.partial">{{ t('todos.partialBackup') }}</p>
      <p v-if="preview?.modules?.length">{{ modules.filter(([key]) => preview?.modules?.includes(key)).map(([, label]) => t(label)).join(' · ') }}</p>
      <InlineNotice v-if="error" role="alert" tone="warning">{{ error }}</InlineNotice>
      <template #footer><Button variant="primary" :disabled="!preview || busy" @click="restore">{{ t('todos.restoreCopy') }}</Button></template>
    </Dialog>
  </SurfacePanel>
</template>

<style scoped>
.workspace-data { display: grid; gap: 14px; min-inline-size: 0; }
h2, p { margin: 0; font-weight: 400; }
h2 { font-size: var(--zj-text-subtitle, 16px); }
p { font-size: var(--zj-text-control, 13px); color: var(--zj-ui-muted); }
.actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.module-status { display: grid; gap: 8px; font-size: var(--zj-text-control, 13px); }
.module-status:empty { display: none; }
fieldset { border: 0; padding: 0; min-width: 0; margin: 0; }
legend { margin-block-end: 8px; font-size: var(--zj-text-control, 13px); }
.versions { display: grid; min-width: 0; gap: 10px; }
pre { white-space: pre-wrap; max-height: 12rem; overflow: auto; }
.workspace-data { overflow-wrap: anywhere; }
</style>
