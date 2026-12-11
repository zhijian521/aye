<script setup lang="ts">
import { CloudAlertIcon, CloudCheckIcon, CloudIcon, RefreshIcon } from '../ui/icons'
import { computed, onUnmounted, ref, watch } from 'vue'
import type { NotesWorkspace } from '../features/notes/notes-workspace'
import type { HabitSync } from '../features/project-todos/habits/habit-sync'
import type { ProjectTodosSync } from '../features/project-todos/project-todos-sync'

const props = defineProps<{
  projects: ProjectTodosSync
  habits: HabitSync
  notes?: NotesWorkspace['sync']
  home?: { session?: number; syncing: boolean; error: string; conflicts: number; lastSynced: number; retry: () => Promise<void> }
}>()
const emit = defineEmits<{ openSettings: []; openNotesConflict: [] }>()
const recentlySynced = ref(false)
const actionFocused = ref(false)
const scope = computed(() => props.home ? 'home' : props.notes ? 'notes' : 'todos')
const session = computed(() => props.home ? props.home.session : props.notes ? props.notes.session.value : props.projects.session.value)
const lastSynced = computed(() => props.home ? props.home.lastSynced : props.notes ? props.notes.lastSynced.value
  : Math.max(props.projects.lastSynced.value, props.habits.lastSynced.value))
let timer: ReturnType<typeof setTimeout> | undefined
watch([lastSynced, scope], ([time]) => {
  clearTimeout(timer)
  const remaining = 3_000 - (Date.now() - time)
  recentlySynced.value = time > 0 && remaining > 0
  if (recentlySynced.value) timer = setTimeout(() => { recentlySynced.value = false }, remaining)
}, { immediate: true })
watch([session, scope], () => { actionFocused.value = false })
onUnmounted(() => clearTimeout(timer))
const label = computed(() => {
  if (!session.value) return ''
  if (props.home) {
    if (props.home.conflicts) return '书签待确认'
    if (props.home.syncing) return '同步中'
    if (props.home.error) return '书签未同步'
    return recentlySynced.value ? '已同步' : ''
  }
  if (props.notes) {
    if (props.notes.conflict.value) return '同步待确认'
    if (props.notes.status.value === 'offline') return '笔记未同步'
    if (props.notes.status.value === 'syncing') return '同步中'
    return recentlySynced.value ? '已同步' : ''
  }
  const { kind } = props.projects.state.value
  if (kind === 'conflict') return '同步待确认'
  if (kind === 'offline' || kind === 'capacity' || kind === 'error') return '待办未同步'
  if (props.habits.state.value === 'offline') return '习惯未同步'
  if (kind === 'checking' || props.projects.writing.value || props.habits.state.value === 'checking' || props.habits.dirty.value) return '同步中'
  return recentlySynced.value ? '已同步' : ''
})
const bookmarkConflict = computed(() => !!props.home?.conflicts)
const attention = computed(() => !!label.value && label.value !== '已同步' && label.value !== '同步中')
const actionable = computed(() => attention.value && !bookmarkConflict.value)
const actionDisabled = computed(() => bookmarkConflict.value || (label.value === '同步中' && !!(props.home || props.notes)))
const isButton = computed(() => actionable.value || actionFocused.value)
const actionLabel = computed(() => {
  if (props.home) return '重试书签同步'
  if (!props.notes) return '打开清单同步设置'
  return props.notes.conflict.value ? '处理笔记同步冲突' : '立即同步笔记'
})
const visibleLabel = computed(() => label.value || (actionFocused.value ? (props.home ? '书签同步' : props.notes ? '笔记同步' : '清单同步') : ''))
const icon = computed(() => {
  if (attention.value) return CloudAlertIcon
  if (label.value === '已同步') return CloudCheckIcon
  return label.value === '同步中' ? RefreshIcon : CloudIcon
})

function activate() {
  if (!isButton.value || actionDisabled.value) return
  if (props.home) void props.home.retry()
  else if (!props.notes) emit('openSettings')
  else if (props.notes.conflict.value) emit('openNotesConflict')
  else if (props.notes.status.value !== 'syncing') void props.notes.sync()
}
</script>

<template>
  <span v-if="session" class="workspace-sync">
    <span class="workspace-sync-announcement" role="status">{{ label }}</span>
    <Transition name="workspace-sync-fade">
      <span v-if="visibleLabel" class="workspace-sync-content">
        <component :is="isButton ? 'button' : 'span'" class="workspace-sync-label"
          :type="isButton ? 'button' : undefined" :aria-hidden="isButton ? undefined : true"
          :aria-label="isButton ? `${visibleLabel}，${actionLabel}` : undefined"
          :aria-disabled="isButton && actionDisabled ? true : undefined"
          :title="isButton ? actionLabel : undefined"
          @focus="actionFocused = true" @blur="actionFocused = false" @click="activate">
          <component :is="icon" aria-hidden="true" />
          <span class="workspace-sync-text">{{ visibleLabel }}</span>
        </component>
      </span>
    </Transition>
  </span>
</template>

<style scoped>
.workspace-sync { display: flex; align-items: center; inline-size: 6.25rem; flex: 0 1 6.25rem; min-inline-size: 0; color: var(--zj-muted); }
.workspace-sync-announcement { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.workspace-sync-content { display: flex; }
.workspace-sync-label {
  display: flex;
  align-items: center;
  gap: 4px;
  min-block-size: 24px;
  padding: 0 3px;
  border: 0;
  border-radius: 5px;
  color: inherit;
  background: transparent;
  font: inherit;
  font-size: 11px;
  font-weight: 400;
  line-height: 1;
  white-space: nowrap;
}
button.workspace-sync-label:hover { background: var(--zj-menu-hover); }
.workspace-sync-content svg { --zj-icon-stroke-width: 1.5; display: block; flex: none; inline-size: 13px; block-size: 13px; }
.workspace-sync-fade-enter-active, .workspace-sync-fade-leave-active { transition: opacity 150ms ease; }
.workspace-sync-fade-enter-from, .workspace-sync-fade-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) {
  .workspace-sync-fade-enter-active, .workspace-sync-fade-leave-active { transition: none; }
}
</style>
