<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Button, Dialog, InlineNotice, SelectField } from '../../ui'
import type { NotesEntry } from '../../contracts/notes'
import type { NotesWorkspace } from './notes-workspace'
import type { NotesConflictSide } from './notes-data'
import { readBody } from './notes-storage'

const props = defineProps<{ workspace: NotesWorkspace }>()
const open = defineModel<boolean>('open', { required: true })
const { conflict, status, message } = props.workspace.sync
const choices = ref<Record<string, NotesConflictSide>>({})
const comparison = ref<{ id: string; mine: string; theirs: string }>()
const comparisonError = ref('')
const loading = ref(false)
const confirmation = ref<NotesConflictSide>()
const rows = computed(() => conflict.value?.rows.filter(item => item.conflict) ?? [])
const canResolve = computed(() => rows.value.every(item => choices.value[item.id]))
const options = [{ value: '', label: '选择版本' }, { value: 'local', label: '使用本机版' }, { value: 'cloud', label: '使用云端版' }]
let compareRequest = 0
watch(conflict, () => {
  ++compareRequest
  choices.value = {}
  comparison.value = undefined
  comparisonError.value = ''
  loading.value = false
  confirmation.value = undefined
  if (!conflict.value && status.value === 'synced') open.value = false
})
watch(status, value => { if (value === 'synced' && !conflict.value) open.value = false })

async function compare(id: string, mine?: NotesEntry, theirs?: NotesEntry) {
  const request = ++compareRequest
  loading.value = true
  comparisonError.value = ''
  comparison.value = undefined
  try {
    const [left, right] = await Promise.all([
      mine?.hash ? readBody(mine.hash) : Promise.resolve(mine ? '文件夹' : '该版本没有此节点。'),
      theirs?.hash ? props.workspace.sync.readRemoteBody(theirs.hash) : Promise.resolve(theirs ? '文件夹' : '该版本没有此节点。'),
    ])
    if (request === compareRequest) comparison.value = { id, mine: left, theirs: right }
  } catch (cause) {
    if (request === compareRequest) comparisonError.value = cause instanceof Error ? cause.message : '无法读取正文。'
  } finally {
    if (request === compareRequest) loading.value = false
  }
}

async function exportLocal() {
  try { await props.workspace.exportBackup() }
  catch (cause) { comparisonError.value = cause instanceof Error ? cause.message : '无法导出备份。' }
}

async function copyLocal(item: NotesEntry) {
  if (!item.hash || loading.value) return
  loading.value = true
  comparisonError.value = ''
  try {
    await props.workspace.create('document', item.title.slice(0, 74) + '（副本）', null, await readBody(item.hash))
    await props.workspace.sync.reconsider()
  } catch (cause) {
    comparisonError.value = cause instanceof Error ? cause.message : '无法另存副本。'
  } finally { loading.value = false }
}

function pathLabel(entries: NotesEntry[], entry: NotesEntry | undefined) {
  if (!entry) return '无此节点'
  const parts = [entry.title]
  let next = entry.parentId
  while (next) {
    const folder = entries.find(item => item.id === next)
    if (!folder) break
    parts.unshift(folder.title)
    next = folder.parentId
  }
  return parts.join(' / ') + (entry.deletedAt !== null ? '（回收站）' : '')
}
</script>

<template>
  <Dialog v-model:open="open" title="笔记同步冲突" size="lg" :dismissible="status !== 'syncing'">
    <div v-if="conflict" class="sync-dialog">
      <p>{{ conflict.reason }}</p>
      <InlineNotice v-if="message || comparisonError" tone="warning" role="alert">{{ comparisonError || message }}</InlineNotice>
      <div v-if="conflict.kind === 'library'" class="versions">
        <section v-for="version in [{ key: 'local' as const, name: '本机目录', entries: conflict.local.entries },
          { key: 'cloud' as const, name: '云端目录', entries: conflict.cloud.entries }]" :key="version.key">
          <h3>{{ version.name }} · {{ version.entries.length }} 项</h3>
          <ul><li v-for="item in version.entries" :key="item.id">
            <span>{{ pathLabel(version.entries, item) }}</span>
            <Button v-if="item.hash" size="sm" variant="ghost" :disabled="status === 'syncing' || loading"
              :aria-label="`查看${version.name}中的${item.title}`"
              @click="compare(item.id, conflict.local.entries.find(entry => entry.id === item.id), conflict.cloud.entries.find(entry => entry.id === item.id))">
              查看正文
            </Button>
          </li></ul>
          <Button size="sm" :disabled="status === 'syncing'" @click="confirmation = version.key">选择{{ version.name }}</Button>
        </section>
      </div>
      <ul v-else class="conflict-rows">
        <li v-for="row in rows" :key="row.id">
          <div class="conflict-row">
            <div class="row-label">
              <div>本机 {{ pathLabel(conflict.local.entries, row.mine) }}</div>
              <div>云端 {{ pathLabel(conflict.cloud.entries, row.theirs) }}</div>
            </div>
            <Button v-if="row.mine?.hash || row.theirs?.hash" size="sm" :disabled="status === 'syncing' || loading"
              @click="compare(row.id, row.mine, row.theirs)">比较正文</Button>
            <Button v-if="row.mine?.hash" size="sm" :disabled="status === 'syncing' || loading"
              @click="copyLocal(row.mine)">另存本机副本</Button>
            <SelectField :model-value="choices[row.id] ?? ''" :label="`为${row.mine?.title ?? row.theirs?.title}选择版本`"
              :options="options" :disabled="status === 'syncing'"
              @update:model-value="value => { if (value === 'local' || value === 'cloud') choices[row.id] = value; else delete choices[row.id] }" />
          </div>
        </li>
      </ul>
      <div v-if="comparison" class="versions comparison">
        <section><h3>本机正文</h3><pre>{{ comparison.mine }}</pre></section>
        <section><h3>云端正文</h3><pre>{{ comparison.theirs }}</pre></section>
      </div>
      <InlineNotice v-if="confirmation" tone="warning">
        将以{{ confirmation === 'local' ? '本机' : '云端' }}目录替换另一端。可以先取消并导出本机备份。
        <template #actions>
          <Button size="sm" :disabled="status === 'syncing'" @click="confirmation = undefined">返回比较</Button>
          <Button size="sm" variant="primary" :disabled="status === 'syncing'" @click="workspace.sync.resolve(confirmation)">确认使用该目录</Button>
        </template>
      </InlineNotice>
    </div>
    <template #footer>
      <div class="sync-actions">
        <Button size="sm" :disabled="status === 'syncing'" @click="open = false">稍后处理</Button>
        <Button v-if="conflict" size="sm" :disabled="status === 'syncing'" @click="exportLocal">导出本机备份</Button>
        <Button v-if="conflict?.kind === 'documents'" size="sm" variant="primary" :disabled="!canResolve || status === 'syncing' || loading"
          @click="workspace.sync.resolve(choices)">应用所选版本</Button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.sync-dialog, .conflict-rows { display: grid; gap: 12px; }
.sync-dialog p, .versions h3 { margin: 0; }
.versions { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: 12px; }
.versions section, .conflict-rows li { display: grid; align-content: start; gap: 8px; padding: 10px; border: 1px solid var(--zj-border); border-radius: 8px; min-inline-size: 0; overflow-wrap: anywhere; }
.versions ul { margin: 0; padding-inline-start: 18px; max-block-size: 12rem; overflow: auto; }
.versions section > button { justify-self: start; }
.conflict-rows { list-style: none; padding: 0; margin: 0; }
.conflict-row, .sync-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.row-label { flex: 1 0 12rem; min-width: 0; }
.comparison pre { white-space: pre-wrap; margin: 0; max-block-size: 15rem; overflow: auto; font: inherit; }
.sync-actions { justify-content: flex-end; }
</style>
