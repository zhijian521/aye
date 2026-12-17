<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { formatDateKey, formatDateTime, t } from '../../localization'
import { Button, InlineNotice, LoadingState, StatusBadge, ZhijianIcons } from '../../ui'
import type { ArchivedProjectTask, ProjectTask } from '../../contracts/project-todos'
import { taskLink } from './task-planning'

const props = defineProps<{
  entry: ArchivedProjectTask
  read: (id: string) => Promise<ProjectTask>
  openExternal?: (url: string) => Promise<void>
}>()
const task = ref<ProjectTask>()
const error = ref('')
const attempt = ref(0)
const body = ref<HTMLElement>()
const link = computed(() => taskLink(task.value?.plan?.link))
const checks = computed(() => task.value?.plan?.checklist ?? [])

watch([() => props.entry.id, attempt], async ([id], _, onCleanup) => {
  let current = true
  onCleanup(() => { current = false })
  task.value = undefined
  error.value = ''
  body.value?.scrollTo(0, 0)
  try {
    const result = await props.read(id)
    if (current) task.value = result
  } catch (cause) {
    if (current) error.value = cause instanceof Error ? cause.message : t('todos.archiveLoadFailed')
  }
}, { immediate: true })

async function openLink(url: string) {
  const entry = props.entry
  try { await props.openExternal?.(url) }
  catch (cause) {
    if (entry === props.entry) error.value = cause instanceof Error ? cause.message : t('todos.archiveLoadFailed')
  }
}
</script>

<template>
  <div ref="body" class="archive-detail">
    <header>
      <StatusBadge tone="success" dot>{{ t('todos.completed') }}</StatusBadge>
      <span :title="entry.projectTitle">{{ entry.projectTitle }}</span>
    </header>
    <h3>{{ entry.title }}</h3>
    <InlineNotice v-if="error" role="alert" tone="warning">
      {{ error }}
      <template #actions><Button size="sm" @click="attempt++">{{ t('common.reload') }}</Button></template>
    </InlineNotice>
    <LoadingState v-else-if="!task" :label="t('todos.archiveLoading')" />
    <template v-if="task">
      <p v-if="task.description">{{ task.description }}</p>
      <template v-if="checks.length">
        <h4>{{ t('todos.checklist') }} <small>{{ checks.filter(item => item.completed).length }} / {{ checks.length }}</small></h4>
        <ul :aria-label="t('todos.checklist')">
          <li v-for="item in checks" :key="item.id">
            <span role="img" :aria-label="item.completed ? t('todos.archiveChecked') : t('todos.archiveUnchecked')" :class="{ checked: item.completed }">
              <ZhijianIcons.CheckIcon v-if="item.completed" />
            </span>
            <span>{{ item.title }}</span>
          </li>
        </ul>
      </template>
      <template v-if="link">
        <Button v-if="openExternal" size="sm" variant="ghost" @click="openLink(link)">{{ t('todos.openLink') }}</Button>
        <a v-else :href="link" target="_blank" rel="noopener noreferrer">{{ t('todos.openLink') }}</a>
      </template>
    </template>
    <dl>
      <template v-if="task?.plan?.date"><dt>{{ t('todos.plannedDate') }}</dt><dd>{{ formatDateKey(task.plan.date) }}</dd></template>
      <template v-if="task?.dueDate"><dt>{{ t('todos.dueDate') }}</dt><dd>{{ formatDateKey(task.dueDate) }}</dd></template>
      <dt>{{ t('todos.archiveCompletedColumn') }}</dt><dd>{{ entry.completedOn ? formatDateKey(entry.completedOn) : t('todos.archiveCompletionDateUnknown') }}</dd>
      <dt>{{ t('todos.archiveStoredColumn') }}</dt><dd>{{ formatDateTime(entry.archivedAt) }}</dd>
    </dl>
  </div>
</template>

<style scoped>
.archive-detail { flex: 1; min-block-size: 0; overflow: auto; overscroll-behavior: contain; overflow-wrap: anywhere; font-size: var(--zj-text-control, 13px); }
header, li { display: flex; gap: 9px; align-items: center; }
header { justify-content: space-between; font-size: var(--zj-text-caption, 12px); }
header > span:last-child { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
header > span:first-child { flex: none; }
h3 { margin: 14px 0 8px; font-size: var(--zj-text-heading, 18px); }
p { margin: 0; white-space: pre-wrap; line-height: 1.65; }
p, dt, small { color: var(--zj-ui-muted); }
h4 { margin: 15px 0 8px; font-size: var(--zj-text-control, 13px); }
small { margin-inline-start: 6px; }
ul { display: grid; gap: 6px; padding: 0; margin: 0 0 10px; }
li span:first-child { display: grid; place-items: center; flex: none; inline-size: 15px; block-size: 15px; border-radius: 5px; box-shadow: inset 0 0 0 1px var(--zj-border); }
.checked { background: var(--zj-status-success-surface); color: var(--zj-status-success-ink); }
a { color: var(--zj-focus); }
dl { display: grid; grid-template-columns: auto 1fr; gap: 7px 10px; padding-top: 13px; margin: 14px 0 0; border-top: 1px solid var(--zj-border); font-size: var(--zj-text-caption, 12px); }
dd { margin: 0; text-align: end; }
@media (max-height: 780px) {
  h3 { margin: 8px 0 5px; font-size: var(--zj-text-subtitle, 16px); }
  h4 { margin-block: 10px 5px; }
  ul { gap: 4px; }
  dl { margin-top: 9px; padding-top: 8px; row-gap: 4px; }
}
</style>
