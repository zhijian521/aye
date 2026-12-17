<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useId, watch } from 'vue'
import { activeLocale, t } from '../../localization'
import {
  Button, Checkbox, Dialog, Disclosure, FileField, IconButton, InlineNotice, MetricCard, SectionHeader,
  SegmentedControl, SelectField, StatusBadge, SurfacePanel, Switch, TextField, ZhijianIcons,
} from '../../ui'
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
const choices = computed(() => (stats.value?.choices ?? []).map(item => ({ value: item.id, label: item.label || t('todos.localSpace') })))
const error = ref('')
const busy = ref(false)
const preview = ref<Counts & { modules?: string[]; partial?: boolean }>()
const exportScope = ref<Record<string, boolean>>({ todos: true, habits: true, bookmarks: true, notes: true, drafts: true })
const backup = shallowRef<unknown>()
const file = ref<File | null>(null)
const importing = ref(false)
const exporting = ref(false)
const fieldId = useId()
const legacyCount = ref<number | null>(null)
async function recoverLegacy() {
  const current = await workspace.ready()
  const id = await workspace.run<string>('legacyCopy', { label: t('todos.recoveredBoard') }, current)
  await workspace.select('copy', { id })
}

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
    if (current.owner) {
      const count = await workspace.run<number | null>('legacyCount', {}, current)
      if (valid()) legacyCount.value = count
    }
  } catch (cause) {
    if (valid()) statsError.value = cause instanceof Error ? cause.message : t('todos.storageInvalid')
  }
}
const transfer = props.sync.transfer!
const conflict = transfer.conflict
const mergedTitle = ref('')
watch(conflict, value => { mergedTitle.value = String(value?.item.body.command.title ?? '') })
const account = computed(() => {
  const owner = props.sync.session.value?.owner
  if (!owner || (space.value?.owner && space.value.owner !== owner)) return
  const [origin, user] = JSON.parse(owner) as [string, string]
  return { origin, user }
})
const cloud = ref<Awaited<ReturnType<typeof props.inspect>>>()
const checking = ref(false)
const checkError = ref('')
watch([account, space], () => {
  cloud.value = undefined
  checking.value = false
  checkError.value = ''
})
const recent = ref(false)
const modules = [
  ['todos', 'todos.scopeTodos', ZhijianIcons.ChecklistIcon],
  ['habits', 'todos.scopeHabits', ZhijianIcons.TargetIcon],
  ['notes', 'todos.scopeNotes', ZhijianIcons.NotebookIcon],
  ['bookmarks', 'todos.scopeBookmarks', ZhijianIcons.LibraryIcon],
] as const
const syncRows = computed(() => modules.map(([key, label, icon]) => ({
  key, label: t(label), icon,
  info: account.value && space.value?.settings[key] && !space.value.settings.paused
    ? props.modulesInfo.find(entry => entry.key === key) : undefined,
})))
const historyOptions = computed(() => [
  { value: 'recent', label: t('todos.threeMonths') },
  { value: 'all', label: t('todos.fullDownload') },
])
const retentionOptions = computed(() => [5, 10].map(count => ({
  value: String(count), label: t('todos.backupCount', { count }),
})))
const incomplete = computed(() => space.value?.owner && stats.value &&
  (workspace.historyIncomplete.value || !stats.value.success || stats.value.downloaded > 0))
const available = computed(() => modules.filter(([key]) => key === 'todos' || stats.value?.modules.includes(key)))
const selected = computed(() => available.value.filter(([key]) => exportScope.value[key]).map(([key]) => key))
const size = (bytes: number) => (bytes / (1024 * 1024)).toFixed(2)
const lastChecked = (time: number) => t('todos.successAt', {
  time: new Date(time).toLocaleString(activeLocale.value, { dateStyle: 'medium', timeStyle: 'short' }),
})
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
  return checkCloud(props.inspect, value => {
    if (value.version !== 1) throw new Error(t('todos.archiveUnavailable'))
    cloud.value = value
  })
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
  const timer = setTimeout(() => { void refresh() }, 350)
  cleanup(() => clearTimeout(timer))
})
watch(space, current => {
  legacyCount.value = null
  error.value = ''
  statsError.value = ''
  stats.value = undefined
  importing.value = false
  exporting.value = false
  if (current) void refresh()
}, { immediate: true })

function changeSpace(id: string) {
  void act(async () => { await workspace.select('copy', { id }) })
}
async function download() {
  const saved = await act(async () => {
    const data = await workspace.run('export', {
      modules: selected.value, drafts: selected.value.includes('notes') && exportScope.value.drafts,
    }, space.value)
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
  })
}
</script>

<template>
  <SurfacePanel as="section" tabindex="-1" class="workspace-data" :aria-label="t('todos.dataSettings')">
    <SectionHeader :title="t('todos.dataSettings')"
      :description="account ? t('todos.target', { username: username ?? account.user, origin: account.origin }) : undefined">
      <template v-if="space" #badge>
        <StatusBadge dot :tone="space.owner && account ? 'success' : 'neutral'">
          {{ t(space.owner ? (account ? 'todos.spaceAccount' : 'todos.spaceOffline') : 'todos.spaceLocal') }}
        </StatusBadge>
      </template>
      <template v-if="space?.owner" #actions>
        <Button v-if="account" size="sm" :disabled="busy || checking" @click="compare">
          <template #icon><ZhijianIcons.CloudIcon class="zj-icon" /></template>
          {{ t('todos.compareAgain') }}
        </Button>
        <Button size="sm" variant="outline" :disabled="busy" @click="act(async () => { await workspace.select('local') })">
          {{ t('todos.accountOffline') }}
        </Button>
      </template>
    </SectionHeader>
    <InlineNotice v-if="!importing && !exporting && (workspace.problem.value || error || statsError)" tone="warning" role="alert">
      {{ workspace.problem.value || error || statsError }}
    </InlineNotice>
    <InlineNotice v-if="space?.owner && !account">{{ t('todos.loginAgain') }}</InlineNotice>
    <SurfacePanel v-if="stats" variant="quiet" class="metrics">
      <div><MetricCard variant="plain" :label="t('todos.activeList')" :value="stats.tasks" /></div>
      <div><MetricCard variant="plain" :label="t('todos.archived')" :value="stats.archives" /></div>
      <div :title="t('todos.reserved', { size: size(stats.bytes), copies: stats.backups.length })">
        <MetricCard variant="plain" :label="t('todos.localSize')" :value="size(stats.bytes)" unit="MB" />
      </div>
      <div><MetricCard variant="plain" :label="t('todos.historyBackups')" :value="stats.backups.length" /></div>
    </SurfacePanel>
    <InlineNotice v-if="checkError" tone="warning" role="alert">{{ checkError }}</InlineNotice>
    <InlineNotice v-else-if="cloud" role="status">
      {{ t('todos.compare', { tasks: cloud.tasks, archives: cloud.archives, size: size(cloud.historyBytes) }) }}
    </InlineNotice>

    <div v-if="space" class="workspace-columns">
      <section class="sync-section" :aria-label="t('todos.cloudSync')">
        <SectionHeader as="h3" :title="t('todos.cloudSync')">
          <template v-if="space.owner && space.settings.paused" #badge>
            <StatusBadge tone="pending" dot>{{ t('todos.syncPaused') }}</StatusBadge>
          </template>
          <template v-if="space.owner" #actions>
            <Button size="sm" :disabled="busy" :title="t('todos.pauseHint')"
              @click="act(() => preferences({ paused: !space!.settings.paused }))">
              {{ t(space.settings.paused ? 'todos.resumeSync' : 'todos.paused') }}
            </Button>
          </template>
        </SectionHeader>
        <template v-if="space.owner">
          <p v-if="space.settings.paused">{{ t('todos.pauseHint') }}</p>
          <div class="rows">
            <div v-for="{ key, label, icon, info } in syncRows" :key="key" class="module-row">
              <component :is="icon" class="zj-icon" />
              <div class="row-copy">
                <label :for="fieldId + key">{{ label }}</label>
                <template v-if="key === 'todos'">
                  <p v-if="stats && (stats.pending || stats.downloaded)">
                    {{ t('todos.pendingCount', { pending: stats.pending, downloaded: stats.downloaded }) }}
                  </p>
                  <p v-if="transfer.busy.value">{{ t('syncSettings.syncing') }}</p>
                  <p v-else-if="stats?.success">{{ lastChecked(Number(stats.success)) }}</p>
                </template>
                <template v-else-if="info">
                  <p v-if="info.conflict">{{ t(key === 'bookmarks' ? 'syncSettings.bookmarkConflict' : 'syncSettings.conflict') }}</p>
                  <p v-else-if="info.error" role="alert">{{ info.error }}</p>
                  <p v-else-if="info.syncing">{{ t('syncSettings.syncing') }}</p>
                  <p v-else-if="info.time">{{ lastChecked(info.time) }}</p>
                  <p v-else>{{ t('syncSettings.waiting') }}</p>
                </template>
              </div>
              <IconButton v-if="key === 'todos'" size="sm" :icon="ZhijianIcons.RefreshIcon" :label="t('todos.retrySync')"
                :title="t('todos.retrySync')" :disabled="busy || checking || !account || transfer.busy.value || space.settings.paused || !space.settings.todos"
                @click="checkCloud(() => transfer.run(true), refresh)" />
              <Button v-else-if="key === 'notes' && info?.conflict" size="sm" @click="emit('openNotesConflict')">{{ t('sync.reviewNotes') }}</Button>
              <IconButton v-else-if="info && !info.conflict" size="sm" :icon="ZhijianIcons.RefreshIcon"
                :label="t(info.error ? 'syncSettings.retry' : 'syncSettings.refresh') + ' · ' + label"
                :title="t(info.error ? 'syncSettings.retry' : 'syncSettings.refresh')" :disabled="busy || checking || info.syncing"
                @click="checkCloud(info.retry)" />
              <Switch :id="fieldId + key" hide-label :label="label" :aria-label="label" :disabled="busy || space.settings.paused"
                :model-value="!!space.settings[key]" @update:model-value="value => act(() => preferences({ [key]: value }))" />
            </div>
          </div>
          <InlineNotice v-if="transfer.failure.value" tone="warning" role="alert">{{ transfer.failure.value }}</InlineNotice>
          <div class="setting-row">
            <span>{{ t('todos.historyRange') }}</span>
            <SegmentedControl :label="t('todos.historyRange')" :options="historyOptions" :disabled="busy || !account"
              :model-value="space.settings.recentOnly ? 'recent' : 'all'"
              @update:model-value="value => act(() => preferences({ recentOnly: value === 'recent' }))" />
          </div>
          <p v-if="space.settings.recentOnly">{{ t('todos.historyKept') }}</p>
        </template>
        <template v-else>
          <SelectField v-if="choices.length > 1" :label="t('todos.activeSpace')" :options="choices"
            :model-value="space.id" :disabled="busy" @update:model-value="changeSpace" />
          <p>{{ t('todos.localHint') }}</p>
          <div v-if="account && !cloud" class="actions">
            <Button :disabled="busy" :loading="checking" @click="compare">{{ t('todos.connectSpace') }}</Button>
          </div>
          <template v-if="account && cloud">
            <p>{{ t('todos.copyHint') }}</p>
            <Checkbox v-model="recent" :label="t('todos.recent')" />
            <div class="actions">
              <Button :disabled="busy" @click="act(() => connect(false))">{{ t('todos.accountSpace') }}</Button>
              <Button v-if="stats?.tasks" :disabled="busy" @click="act(() => connect(true))">{{ t('todos.copyActive') }}</Button>
            </div>
          </template>
        </template>
      </section>

      <section class="backup-section" :aria-label="t('todos.localBackup')">
        <SectionHeader as="h3" :title="t('todos.localBackup')">
          <template #actions>
            <Button size="sm" variant="primary" :disabled="!stats || busy" @click="act(async () => { await workspace.run('snapshot'); await refresh() })">
              <template #icon><ZhijianIcons.ArchiveIcon class="zj-icon" /></template>
              {{ t('todos.createBackup') }}
            </Button>
          </template>
        </SectionHeader>
        <div class="rows">
          <div class="setting-row">
            <label :for="fieldId + 'automatic'">{{ t('todos.autoBackup') }}</label>
            <Switch :id="fieldId + 'automatic'" hide-label :model-value="!!space.settings.automaticBackup" :disabled="busy"
              :label="t('todos.autoBackup')" :aria-label="t('todos.autoBackup')" @update:model-value="value => act(() => preferences({ automaticBackup: value }))" />
          </div>
          <div class="setting-row">
            <span>{{ t('todos.retention') }}</span>
            <SegmentedControl :label="t('todos.retention')" :options="retentionOptions" :disabled="busy"
              :model-value="space.settings.tenBackups ? '10' : '5'"
              @update:model-value="value => act(() => preferences({ tenBackups: value === '10' }))" />
          </div>
          <div class="setting-row">
            <Disclosure v-if="stats?.backups.length" :summary="t('todos.viewBackups')">
              <div class="actions">
                <Button v-for="item in stats.backups" :key="item.id" size="sm" :disabled="busy"
                  @click="act(() => inspectSnapshot(item.id))">{{ new Date(item.created).toLocaleString(activeLocale) }}</Button>
              </div>
            </Disclosure>
            <p v-else>{{ t('todos.noBackups') }}</p>
          </div>
        </div>
        <div class="backup-files">
          <Button :disabled="!stats || busy" @click="exporting = true">
            <template #icon><ZhijianIcons.DownloadIcon class="zj-icon" /></template>
            {{ t('todos.backup') }}
          </Button>
          <Button :disabled="!stats || busy" @click="importing = true">
            <template #icon><ZhijianIcons.UploadIcon class="zj-icon" /></template>
            {{ t('todos.restoreBackup') }}
          </Button>
        </div>
        <p v-if="incomplete">{{ t('todos.partialBackup') }}</p>
      </section>
    </div>
    <div v-if="space?.owner && conflict" class="versions">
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
    <InlineNotice v-if="legacyCount != null" tone="warning">{{ t('todos.oldBoard', { count: legacyCount }) }}
      <template #actions><Button size="sm" :disabled="busy" @click="act(recoverLegacy)">{{ t('todos.restoreCopy') }}</Button></template>
    </InlineNotice>
    <footer class="workspace-footer">
      <Disclosure :summary="t('todos.dataScope')">
        <p>{{ t('todos.tenBackups') }}</p>
        <p>{{ t('todos.backupRange') }}</p>
        <p>{{ t('todos.otherModules') }}</p>
        <p v-if="providerRevision !== undefined">{{ t('todos.providerRevision', { revision: providerRevision }) }}</p>
      </Disclosure>
      <p v-if="space?.owner && account"><ZhijianIcons.InfoIcon class="zj-icon" />{{ t('todos.keepOffline') }}</p>
    </footer>

    <Dialog v-model:open="exporting" :title="t('todos.backup')" :description="t('todos.exportScope')"
      :close-label="t('common.closeDialog')" :dismissible="!busy">
      <div class="dialog-content">
        <div class="export-options">
          <div v-for="[key, label] in available" :key="key">
            <Checkbox :model-value="!!exportScope[key]" :label="t(label)"
              :disabled="busy" @update:model-value="value => exportScope[key] = value" />
            <div v-if="key === 'notes' && exportScope.notes" class="draft-option">
              <Checkbox v-model="exportScope.drafts" size="sm" :disabled="busy" :label="t('todos.exportDrafts')" />
            </div>
          </div>
        </div>
        <p>{{ t('todos.backupRange') }}</p>
        <InlineNotice v-if="exportScope.todos && incomplete" tone="warning">{{ t('todos.partialBackup') }}</InlineNotice>
        <InlineNotice v-if="error" role="alert" tone="warning">{{ error }}</InlineNotice>
      </div>
      <template #footer>
        <div class="actions dialog-actions">
          <Button variant="ghost" :disabled="busy" @click="exporting = false">{{ t('common.cancel') }}</Button>
          <Button variant="primary" :disabled="busy || !selected.length" @click="download">{{ t('todos.backup') }}</Button>
        </div>
      </template>
    </Dialog>
    <Dialog v-model:open="importing" :title="t('todos.restoreBackup')" :description="t('todos.backupHint')" :close-label="t('common.closeDialog')">
      <div class="dialog-content">
        <FileField v-model="file" :label="t('common.chooseFile')" :choose-label="t('common.chooseFile')" :empty-label="t('common.noFile')" accept=".json" :disabled="busy" />
        <p v-if="preview">{{ t('todos.dataCounts', { tasks: preview.tasks, archives: preview.archives }) }}</p>
        <p v-if="preview?.partial">{{ t('todos.partialBackup') }}</p>
        <p v-if="preview?.modules?.length">{{ modules.filter(([key]) => preview?.modules?.includes(key)).map(([, label]) => t(label)).join(' · ') }}</p>
        <InlineNotice v-if="error" role="alert" tone="warning">{{ error }}</InlineNotice>
      </div>
      <template #footer>
        <div class="actions dialog-actions">
          <Button variant="primary" :disabled="!preview || busy" @click="restore">{{ t('todos.restoreCopy') }}</Button>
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
  gap: var(--zj-space-lg);
  font-size: var(--zj-text-control);
  overflow-wrap: anywhere;
}
p { margin: 0; font-size: var(--zj-text-caption); color: var(--zj-ui-muted); line-height: 1.55; }
.metrics {
  --zj-panel-padding: 13px 0;
  --zj-metric-number-size: clamp(26px, 4cqi, 34px);
  --zj-metric-plain-ink: var(--zj-display-ink);
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  row-gap: 16px;
}
.metrics > div { padding-inline: clamp(12px, 2.4cqi, 28px); }
.metrics > div + div { border-inline-start: 1px solid var(--zj-border); }
.workspace-columns {
  --zj-section-heading-size: var(--zj-text-section);
  display: grid;
  grid-template-columns: minmax(0, 1.12fr) minmax(0, 1fr);
  column-gap: clamp(18px, 3cqi, 36px);
}
.sync-section, .backup-section, .versions { display: grid; min-inline-size: 0; align-content: start; gap: 10px; }
.backup-section { padding-inline-start: clamp(18px, 3cqi, 36px); border-inline-start: 1px solid var(--zj-border); }
.actions, .setting-row, .module-row { display: flex; align-items: center; gap: 8px; }
.actions, .setting-row { flex-wrap: wrap; }
.setting-row { justify-content: space-between; }
.setting-row, .module-row { min-block-size: 44px; padding-block: 6px; }
.rows > * + * { border-block-start: 1px solid var(--zj-border); }
.row-copy { flex: 1; min-inline-size: 0; }
.row-copy p { margin-block-start: 2px; font-variant-numeric: tabular-nums; }
.rows label { cursor: pointer; }
.module-row > .zj-icon { color: var(--zj-ui-muted); inline-size: 17px; block-size: 17px; flex: none; }
.backup-files, .export-options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.export-options { grid-template-columns: repeat(auto-fit, minmax(min(180px, 100%), 1fr)); gap: 14px; }
.draft-option { margin: 6px 0 0 25px; color: var(--zj-ui-muted); }
.dialog-content { display: grid; gap: 14px; }
.dialog-actions { justify-content: flex-end; }
.workspace-footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: baseline;
  gap: 4px 16px;
  padding-block-start: 10px;
  border-block-start: 1px solid var(--zj-border);
  font-size: var(--zj-text-caption);
}
.workspace-footer > p { display: flex; align-items: start; gap: 6px; max-inline-size: 100%; }
.workspace-footer .zj-icon { margin-block-start: 2px; inline-size: 15px; block-size: 15px; flex: none; }
.workspace-footer details[open] { flex-basis: 100%; }
pre { white-space: pre-wrap; max-height: 12rem; overflow: auto; }
@container (max-width: 700px) {
  .workspace-columns { grid-template-columns: minmax(0, 1fr); row-gap: 16px; }
  .backup-section { border-inline-start: 0; padding-inline-start: 0; border-block-start: 1px solid var(--zj-border); padding-block-start: 16px; }
}
@container (max-width: 440px) {
  .metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .metrics > :nth-child(odd) { border-inline-start: 0; }
}
</style>
