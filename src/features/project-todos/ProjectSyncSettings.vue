<script setup lang="ts">
import { CalendarCheck2, ChevronRight, ListTodo } from '@lucide/vue'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'

import { Button, ConfirmDialog, PageHeading, StatusBadge, SurfacePanel } from '../../ui'
import type { StatusTone } from '../../ui'
import type { HabitSync } from './habits/habit-sync'
import { projectCapacityNotice } from './project-todos-sync'
import type { ProjectTodosSync } from './project-todos-sync'
import { inboxProjectId, projectDisplayName } from './task-planning'

const props = defineProps<{ sync: ProjectTodosSync; habits: HabitSync }>()
const state = computed(() => props.sync.state.value)
const choosing = computed(() => props.sync.choosing.value)
const projectBusy = computed(() => state.value.kind === 'checking' || props.sync.writing.value)
const habitHeading = useTemplateRef<HTMLElement>('habitHeading')
const habitRefreshing = ref(false)
const importOpen = ref(false)
const importBusy = ref(false)
const importError = ref('')
const dateTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })

const projectStatus = computed<{ label: string; tone: StatusTone; detail: string; action?: string }>(() => {
  if (props.sync.writing.value) return { label: '同步中', tone: 'pending', detail: '正在保存清单更新。', action: '重新同步' }
  switch (state.value.kind) {
    case 'local': return { label: '本机保存', tone: 'neutral', detail: '登录后自动核对本机和云端清单。' }
    case 'ready': return { label: '已同步', tone: 'success', detail: '本机与云端清单已同步。', action: '重新同步' }
    case 'capacity': return { label: '超出云端容量', tone: 'warning', detail: projectCapacityNotice, action: '重试同步' }
    case 'offline': return { label: '待办未同步', tone: 'warning', detail: `${state.value.message} 可继续在本机编辑。`, action: '重试同步' }
    case 'error': return { label: '待办未同步', tone: 'warning', detail: state.value.message, action: '重试同步' }
    case 'conflict': return { label: '待确认', tone: 'warning', detail: '请在下方比较两份清单，再选择要保留的版本。' }
    case 'checking': return { label: '同步中', tone: 'pending', detail: '正在核对本机和云端清单。', action: '重新同步' }
  }
})

const habitSyncing = computed(() => habitRefreshing.value || props.habits.state.value === 'checking' || props.habits.dirty.value)
const habitStatus = computed<{ label: string; tone: StatusTone; detail: string }>(() => {
  if (props.habits.session.value) {
    if (props.habits.state.value === 'offline' && !habitRefreshing.value) return {
      label: '习惯未同步', tone: 'warning', detail: props.habits.error.value,
    }
    if (habitSyncing.value) return { label: '同步中', tone: 'pending', detail: '正在处理本机和云端更新。' }
    return { label: '已同步', tone: 'success', detail: '登录同一账号的设备会自动更新习惯和打卡。' }
  }
  return { label: '本机保存', tone: 'neutral', detail: '未登录时创建的习惯不会自动上传，可在登录后手动迁入。' }
})

watch(props.habits.session, () => {
  importOpen.value = false
  importError.value = ''
  importBusy.value = false
  habitRefreshing.value = false
})

async function refreshHabits() {
  const current = props.habits.session.value
  habitRefreshing.value = true
  try { await props.habits.refresh() } finally {
    if (props.habits.session.value === current) habitRefreshing.value = false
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
    habitHeading.value?.focus({ preventScroll: true })
  } catch (cause) {
    if (props.habits.session.value === current) importError.value = cause instanceof Error ? cause.message : '无法迁入本机习惯，请重试。'
  } finally {
    if (props.habits.session.value === current) importBusy.value = false
  }
}

function exportVersions() {
  const snapshot = state.value
  if (snapshot.kind !== 'conflict') return
  const data = { format: 'aye-project-todos-conflict', version: 1, exportedAt: new Date().toISOString(),
    local: { revision: snapshot.local.revision, projects: snapshot.local.projects },
    cloud: { revision: snapshot.cloud.revision, projects: snapshot.cloud.projects } }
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
    { source: 'local' as const, name: '本机数据', effect: '将本机清单同步到当前账号，替换云端清单。', projects: snapshot.local.projects },
    { source: 'cloud' as const, name: '云端数据', effect: '将云端清单下载到本机，替换本机清单。', projects: snapshot.cloud.projects },
  ].map(version => ({
    ...version, projectCount: version.projects.filter(project => project.id !== inboxProjectId).length,
    tasks: version.projects.reduce((count, project) => count + project.tasks.length, 0),
  }))
})
</script>

<template>
  <div class="sync-settings">
    <PageHeading title="清单同步" description="查看本机与云端的同步状态，管理待办、项目和习惯。" />

    <div class="sync-overview">
      <SurfacePanel as="section" class="sync-card" aria-labelledby="project-sync-heading">
        <header class="sync-card-header">
          <span class="sync-card-icon"><ListTodo :size="17" :stroke-width="1.5" aria-hidden="true" /></span>
          <h2 id="project-sync-heading">待办与项目</h2>
          <StatusBadge dot :tone="projectStatus.tone" role="status">{{ projectStatus.label }}</StatusBadge>
        </header>
        <p :role="projectStatus.tone === 'warning' && state.kind !== 'conflict' ? 'alert' : undefined">{{ projectStatus.detail }}</p>
        <footer v-if="sync.lastSynced.value || projectStatus.action" class="sync-card-footer">
          <span v-if="sync.lastSynced.value" class="sync-time">上次同步 <time :datetime="new Date(sync.lastSynced.value).toISOString()">{{ dateTime.format(sync.lastSynced.value) }}</time></span>
          <Button v-if="projectStatus.action" size="sm" :loading="projectBusy" :disabled="choosing" @click="sync.refresh()">{{ projectStatus.action }}</Button>
        </footer>
      </SurfacePanel>

      <SurfacePanel as="section" class="sync-card" aria-labelledby="habit-sync-heading">
        <header class="sync-card-header">
          <span class="sync-card-icon"><CalendarCheck2 :size="17" :stroke-width="1.5" aria-hidden="true" /></span>
          <h2 id="habit-sync-heading" ref="habitHeading" tabindex="-1">习惯与记录</h2>
          <StatusBadge dot :tone="habitStatus.tone" role="status">{{ habitStatus.label }}</StatusBadge>
        </header>
        <p :role="habitStatus.tone === 'warning' ? 'alert' : undefined">{{ habitStatus.detail }}</p>
        <footer v-if="habits.session.value" class="sync-card-footer">
          <span v-if="habits.lastSynced.value" class="sync-time">上次同步 <time :datetime="new Date(habits.lastSynced.value).toISOString()">{{ dateTime.format(habits.lastSynced.value) }}</time></span>
          <Button size="sm" :loading="habitRefreshing" :disabled="habitSyncing && habitStatus.tone !== 'warning' && !habitRefreshing"
            @click="refreshHabits">{{ habitStatus.tone === 'warning' ? '重试习惯同步' : '同步习惯' }}</Button>
        </footer>
        <div v-if="habits.guestCount.value" class="sync-import">
          <p>本机有 {{ habits.guestCount.value }} 个未归入账号的习惯。</p>
          <Button size="sm" variant="ghost" aria-haspopup="dialog" @click="importError = ''; importOpen = true">迁入本机习惯</Button>
        </div>
      </SurfacePanel>
    </div>

    <section v-if="state.kind === 'conflict'" class="sync-conflict" aria-labelledby="sync-conflict-heading">
      <header class="sync-conflict-header">
        <div>
          <h2 id="sync-conflict-heading">比较清单版本</h2>
          <p>{{ state.differentOwner
            ? '本机清单曾与另一账号同步。请选择要在当前账号使用的清单。'
            : '本机与云端清单有冲突。请选择一份，用于本机和云端。' }}</p>
          <p>可以先导出两份清单备查。导出文件含任务内容，目前不支持直接导入。</p>
        </div>
        <div class="sync-conflict-actions">
          <Button size="sm" :disabled="choosing" @click="sync.refresh()">重新核对</Button>
          <Button size="sm" :disabled="choosing" @click="exportVersions">导出两份清单</Button>
        </div>
      </header>
      <p v-if="state.message" class="sync-upload-issue" role="alert">{{ state.message }}</p>
      <div class="sync-choices">
        <SurfacePanel v-for="version in versions" :key="version.source" as="section" variant="quiet" class="sync-choice"
          :aria-label="version.name">
          <h3>{{ version.name }}</h3>
          <p>{{ version.projectCount }} 个项目 · {{ version.tasks }} 项任务</p>
          <details v-if="version.projects.length">
            <summary><ChevronRight :size="13" aria-hidden="true" />查看项目和任务</summary>
            <ul class="project-preview">
              <li v-for="project in version.projects" :key="project.id">
                <h4>{{ projectDisplayName(project) }}<span v-if="project.archived"> · 已归档</span></h4>
                <p v-if="project.description" class="task-description">{{ project.description }}</p>
                <time v-if="project.dueDate" :datetime="project.dueDate">项目截止 {{ project.dueDate }}</time>
                <ul v-if="project.tasks.length">
                  <li v-for="task in project.tasks" :key="task.id">
                    {{ task.title }} · {{ task.completed ? '已完成' : '待完成' }}
                    <time v-if="task.completedOn" :datetime="task.completedOn"> · 完成于 {{ task.completedOn }}</time>
                    <time v-if="task.dueDate" :datetime="task.dueDate"> · {{ task.dueDate }}</time>
                    <time v-if="task.plan?.date" :datetime="task.plan.date"> · 计划 {{ task.plan.date }}</time>
                    <p v-if="task.description" class="task-description">{{ task.description }}</p>
                    <ul v-if="task.plan?.checklist.length">
                      <li v-for="item in task.plan.checklist" :key="item.id">{{ item.title }} · {{ item.completed ? '已完成' : '待完成' }}</li>
                    </ul>
                    <p v-if="task.plan?.link" class="task-description">{{ task.plan.link }}</p>
                  </li>
                </ul>
              </li>
            </ul>
          </details>
          <p>{{ version.effect }}</p>
          <p v-if="version.source === 'local' && state.localUploadIssue" class="sync-upload-issue">{{ state.localUploadIssue }}</p>
          <Button variant="primary" size="sm" :disabled="choosing || (version.source === 'local' && !!state.localUploadIssue)"
            @click="sync.choose(version.source)">使用{{ version.name }}</Button>
        </SurfacePanel>
      </div>
    </section>

    <ConfirmDialog v-model:open="importOpen" title="迁入本机习惯" confirm-label="迁入习惯"
      description="将本机习惯目标和打卡记录迁入当前账号，并同步到此账号的其他设备。"
      :error="importError" :busy="importBusy" @confirm="importLocal" />
  </div>
</template>

<style scoped>
.sync-settings { display: grid; gap: 18px; max-inline-size: 68rem; }
.sync-overview, .sync-choices { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr)); gap: 12px; }
.sync-card { display: grid; grid-template-rows: auto 1fr auto; gap: 12px; }
.sync-card-header { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.sync-card-icon {
  display: grid;
  place-items: center;
  inline-size: 30px;
  block-size: 30px;
  border-radius: 9px;
  background: #24282610;
  box-shadow: inset 0 1px 2px #24282625, 0 1px #ffffff40;
  color: var(--zj-muted);
}
.sync-card-header h2 { flex: 1 1 auto; }
.sync-card-header h2, .sync-conflict-header h2, .sync-choice h3 { margin: 0; font-size: 15px; font-weight: 400; }
.sync-card p, .sync-conflict p, .sync-choice h4 { margin: 0; font-size: 12px; line-height: 1.6; font-weight: 400; overflow-wrap: anywhere; }
.sync-card p, .sync-conflict-header p { color: var(--zj-muted); }
.sync-card p[role='alert'], .sync-upload-issue { color: var(--zj-status-warning-ink); }
.sync-card-footer, .sync-import {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding-block-start: 10px;
  border-block-start: 1px solid var(--zj-border);
}
.sync-card-footer button, .sync-import button { margin-inline-start: auto; }
.sync-time { font-size: 11px; color: var(--zj-muted); }
.sync-conflict { display: grid; gap: 12px; padding-block-start: 14px; border-block-start: 1px solid var(--zj-border); }
.sync-conflict-header { display: flex; align-items: end; justify-content: space-between; flex-wrap: wrap; gap: 8px 16px; }
.sync-conflict-header h2 { margin-block-end: 4px; }
.sync-conflict-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.sync-choice { display: flex; flex-direction: column; align-items: start; gap: 8px; min-inline-size: 0; overflow-wrap: anywhere; }
.sync-choice details { max-inline-size: 100%; }
.sync-choice summary { display: flex; align-items: center; gap: 3px; font-size: 12px; cursor: pointer; }
.sync-choice summary::-webkit-details-marker { display: none; }
.sync-choice details[open] summary svg { rotate: 90deg; }
.sync-choice button { margin-block-start: auto; }
.project-preview { margin: 6px 0 0; max-block-size: 13rem; overflow: auto; padding-inline-start: 18px; font-size: 12px; }
.project-preview ul { padding-inline-start: 14px; }
.project-preview li { margin-block-end: 4px; }
.task-description { white-space: pre-wrap; }
</style>
