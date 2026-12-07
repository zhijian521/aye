<script setup lang="ts">
import { computed } from 'vue'

import { Button, InlineNotice, LoadingState, PageHeading, SurfacePanel } from '../../ui'
import { projectCapacityNotice } from './project-todos-sync'
import type { ProjectTodosSync } from './project-todos-sync'
import { inboxProjectId, projectDisplayName } from './task-planning'

const props = defineProps<{ sync: ProjectTodosSync }>()
const state = computed(() => props.sync.state.value)
const choosing = computed(() => props.sync.choosing.value)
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
    <PageHeading title="清单同步" />
    <LoadingState v-if="state.kind === 'checking'" label="正在核对本机与云端清单…" />
    <InlineNotice v-else-if="state.kind === 'local'">当前清单保存在本机，登录后会核对云端数据。</InlineNotice>
    <InlineNotice v-else-if="state.kind === 'ready'" role="status" tone="success">
      本机与云端清单已同步。
      <template #actions><Button size="sm" @click="sync.refresh()">重新同步</Button></template>
    </InlineNotice>
    <InlineNotice v-else-if="state.kind === 'capacity'" role="alert" tone="warning">
      {{ projectCapacityNotice }} 编辑入口在「工作台 → 日常事务 → 待办清单」。
      <template #actions><Button size="sm" @click="sync.refresh()">重试同步</Button></template>
    </InlineNotice>
    <InlineNotice v-else-if="state.kind === 'offline' || state.kind === 'error'" role="alert" tone="warning">
      {{ state.message }}
      <template v-if="state.kind === 'offline'">可在「工作台 → 日常事务 → 待办清单」继续编辑。</template>
      <template #actions><Button size="sm" @click="sync.refresh()">重试同步</Button></template>
    </InlineNotice>
    <template v-else>
      <InlineNotice tone="warning">
        {{ state.differentOwner
          ? '本机清单曾与另一账号同步。请选择要在当前账号使用的清单。'
          : '本机与云端清单有冲突。请选择一份，用于本机和云端。' }}
        可先导出两份清单备查；导出文件含任务内容，当前不支持直接导入。
        <template #actions>
          <Button size="sm" :disabled="choosing" @click="sync.refresh()">重新核对</Button>
          <Button size="sm" :disabled="choosing" @click="exportVersions">导出两份清单</Button>
        </template>
      </InlineNotice>
      <InlineNotice v-if="state.message" role="alert" tone="warning">{{ state.message }}</InlineNotice>
      <div class="sync-choices">
        <SurfacePanel v-for="version in versions" :key="version.source" as="section" variant="quiet" class="sync-choice"
          :aria-label="version.name">
          <h2>{{ version.name }}</h2>
          <p>{{ version.projectCount }} 个项目 · {{ version.tasks }} 项任务</p>
          <details v-if="version.projects.length">
            <summary>查看项目和任务</summary>
            <ul class="project-preview">
              <li v-for="project in version.projects" :key="project.id">
                <h3>{{ projectDisplayName(project) }}<span v-if="project.archived"> · 已归档</span></h3>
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
    </template>
  </div>
</template>

<style scoped>
.sync-settings { display: grid; gap: 14px; }
.sync-choices { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); gap: 12px; }
.sync-choice { display: grid; gap: 8px; align-content: start; justify-items: start; overflow-wrap: anywhere; }
.sync-choice h2 { margin: 0; font-size: 15px; font-weight: 400; }
.sync-choice h3, .sync-choice p { margin: 0; font-size: 12px; font-weight: 400; }
.sync-choice summary { font-size: 12px; cursor: pointer; }
.project-preview { margin: 6px 0 0; max-block-size: 13rem; overflow: auto; padding-inline-start: 18px; font-size: 12px; }
.project-preview ul { padding-inline-start: 14px; }
.project-preview li { margin-block-end: 4px; }
.task-description { white-space: pre-wrap; }
.sync-upload-issue { color: var(--zj-status-warning-ink); }
</style>
