<script setup lang="ts">
import { Cloud, CloudAlert, CloudCheck, RefreshCw } from '@lucide/vue'
import { computed, onUnmounted, ref, watch } from 'vue'
import type { HabitSync } from './habits/habit-sync'
import type { ProjectTodosSync } from './project-todos-sync'

const props = defineProps<{ projects: ProjectTodosSync; habits: HabitSync }>()
const emit = defineEmits<{ openSettings: [] }>()
const recentlySynced = ref(false)
const settingsFocused = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
watch([props.projects.lastSynced, props.habits.lastSynced], (current, previous) => {
  clearTimeout(timer)
  recentlySynced.value = current.some((time, index) => time > 0 && time !== previous[index])
  if (recentlySynced.value) timer = setTimeout(() => { recentlySynced.value = false }, 3_000)
})
watch(props.projects.session, () => { settingsFocused.value = false })
onUnmounted(() => clearTimeout(timer))
const label = computed(() => {
  if (!props.projects.session.value) return ''
  const { kind } = props.projects.state.value
  if (kind === 'conflict') return '同步待确认'
  if (kind === 'offline' || kind === 'capacity' || kind === 'error') return '待办未同步'
  if (props.habits.state.value === 'offline') return '习惯未同步'
  if (kind === 'checking' || props.projects.writing.value || props.habits.state.value === 'checking' || props.habits.dirty.value) return '同步中'
  return recentlySynced.value ? '已同步' : ''
})
const actionable = computed(() => !!label.value && label.value !== '已同步' && label.value !== '同步中')
const isButton = computed(() => actionable.value || settingsFocused.value)
const visibleLabel = computed(() => label.value || (settingsFocused.value ? '清单同步' : ''))
const icon = computed(() => {
  if (actionable.value) return CloudAlert
  if (label.value === '已同步') return CloudCheck
  return label.value === '同步中' ? RefreshCw : Cloud
})
</script>

<template>
  <span v-if="projects.session.value" class="todo-sync">
    <span class="todo-sync-announcement" role="status">{{ label }}</span>
    <Transition name="todo-sync-fade">
      <span v-if="visibleLabel" class="todo-sync-content">
        <component :is="isButton ? 'button' : 'span'" class="todo-sync-label"
          :type="isButton ? 'button' : undefined" :aria-hidden="isButton ? undefined : true"
          :aria-label="isButton ? `${visibleLabel}，打开清单同步设置` : undefined" :title="isButton ? '打开清单同步设置' : undefined"
          @focus="settingsFocused = true" @blur="settingsFocused = false" @click="isButton && emit('openSettings')">
          <component :is="icon" :size="13" :stroke-width="1.5" aria-hidden="true" />
          <span class="todo-sync-text">{{ visibleLabel }}</span>
        </component>
      </span>
    </Transition>
  </span>
</template>

<style scoped>
.todo-sync { display: flex; align-items: center; inline-size: 6.25rem; flex: 0 1 6.25rem; min-inline-size: 0; color: var(--zj-muted); }
.todo-sync-announcement { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.todo-sync-content { display: flex; }
.todo-sync-label {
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
button.todo-sync-label:hover { background: #ffffff29; }
.todo-sync-content svg { display: block; flex: none; }
.todo-sync-fade-enter-active, .todo-sync-fade-leave-active { transition: opacity 150ms ease; }
.todo-sync-fade-enter-from, .todo-sync-fade-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) {
  .todo-sync-fade-enter-active, .todo-sync-fade-leave-active { transition: none; }
}
</style>
