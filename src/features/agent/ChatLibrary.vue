<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'

import { chatError, type ChatChange, type ChatError, type ChatSummary } from '../../contracts/agent-chat'
import type { WorkSummary } from '../../contracts/agent-projects'
import { formatDateTime, t } from '../../localization'
import {
    Button,
    ConfirmDialog,
    Dialog,
    IconButton,
    InlineNotice,
    SearchField,
    SegmentedControl,
    SelectField,
    TextField,
    ZhijianIcons,
} from '../../ui'
import type { ChatSession } from './chat'
import { projectDirectoryLabel } from './project-directory'
import type { ProjectWorkState } from './project-work'

const props = defineProps<{ chat: ChatSession; editId: string; projects?: ProjectWorkState }>()
const emit = defineEmits<{ select: []; project: [id: string, projectId: string] }>()
const { state } = props.chat
const open = defineModel<boolean>('open', { required: true })
const query = ref('')
const group = ref('')
const scope = ref('recent')
const scopes = computed(() => [
    { value: 'recent', label: t('agent.library.recent') },
    { value: 'chat', label: t(props.chat.assistant ? 'agent.controls.assistant' : 'agent.chat.title') },
    { value: 'projects', label: t('agent.controls.project') },
    { value: 'archived', label: t('agent.library.archived') },
])
const search = useTemplateRef('search')
const list = useTemplateRef('list')
const found = ref<WorkSummary[]>()
const more = ref<string[]>([])
const revision = ref(0)
const projectSessions = computed(() =>
    ['projects', 'recent'].includes(scope.value) ? (props.projects?.sessions.value ?? []) : [],
)
const tasks = computed(() => {
    if (group.value || !['projects', 'recent'].includes(scope.value)) return []
    if (!query.value.trim()) return projectSessions.value
    return found.value ?? []
})
watch([query, open, scope, group], (_, __, cleanup) => {
    const version = ++revision.value
    found.value = undefined
    more.value = []
    if (
        !open.value ||
        !query.value.trim() ||
        !props.projects ||
        group.value ||
        !['projects', 'recent'].includes(scope.value)
    )
        return
    const timer = setTimeout(async () => {
        const page = await props.projects?.search(query.value.trim())
        if (version !== revision.value || !page) return
        found.value = page.sessions
        more.value = page.more
    }, 150)
    cleanup(() => clearTimeout(timer))
})
async function older() {
    const version = revision.value
    const id = more.value[0]
    if (!query.value.trim()) return props.projects?.loadMore(props.projects.more.value[0])
    const offset = found.value?.filter((item) => item.projectId === id).length
    const page = await props.projects?.search(query.value.trim(), id, offset)
    if (!page || version !== revision.value || offset !== found.value?.filter((item) => item.projectId === id).length)
        return
    found.value?.push(...page.sessions)
    if (!page.more.length) more.value.shift()
}
const editing = ref<ChatSummary>()
const deleting = ref<ChatSummary>()
const title = ref('')
const groupName = ref('')
const error = ref<ChatError>()
const groupList = useId()
const groups = computed(() => [...new Set(state.chats.map((item) => item.group).filter(Boolean))].sort())
const options = computed(() => [
    { value: '', label: t('agent.library.all') },
    ...groups.value.map((label) => ({ value: label, label })),
])
const chats = computed(() =>
    state.chats.filter((item) => scope.value !== 'projects' && !!item.archived === (scope.value === 'archived')),
)
const results = computed(() => {
    const term = query.value.trim().toLowerCase()
    return chats.value.filter(
        (item) =>
            (!group.value || group.value === item.group) &&
            [item.title, item.group, item.profile?.model, item.profile?.baseUrl].some((value) =>
                value?.toLowerCase().includes(term),
            ),
    )
})
// Reserve the unfiltered rows so narrowing a long list doesn't move the search field.
const rows = computed(() => chats.value.length + projectSessions.value.length)

watch(
    () => props.editId,
    () => {
        open.value = false
    },
)
watch(scope, (value) => {
    if (value === 'projects') group.value = ''
})
watch([query, group, scope], () => list.value?.scrollTo(0, 0), { flush: 'post' })
watch(open, (visible) => {
    if (visible) void nextTick(() => search.value?.$el.querySelector('input')?.focus())
    query.value = group.value = ''
    editing.value = deleting.value = undefined
    scope.value = 'recent'
    error.value = undefined
})

function edit(item: ChatSummary) {
    editing.value = item
    title.value = item.title
    groupName.value = item.group ?? ''
    void nextTick(() => list.value?.querySelector<HTMLInputElement>('form input')?.focus())
}

async function apply(item: ChatSummary, change: ChatChange) {
    if (state.managing) return
    error.value = undefined
    try {
        await props.chat.manage(item, change)
        editing.value = undefined
        if (!groups.value.includes(group.value)) group.value = ''
    } catch (reason) {
        error.value = chatError(reason)
    } finally {
        deleting.value = undefined
    }
}

function select(item: ChatSummary) {
    open.value = false
    emit('select')
    if (item.id !== state.current) void props.chat.select(item.id)
}

function openProject(task: (typeof tasks.value)[number]) {
    open.value = false
    emit('project', task.id, task.projectId)
}
</script>

<template>
    <Dialog
        v-if="open"
        v-model:open="open"
        class="chat-library"
        size="lg"
        :title="t('agent.library.open')"
        :dismissible="!state.managing"
        :close-label="t('common.closeDialog')"
    >
        <SearchField
            ref="search"
            v-model="query"
            :label="t('common.search')"
            :placeholder="t('agent.library.search')"
        />
        <div class="filters">
            <SegmentedControl v-model="scope" :label="t('agent.library.open')" :options="scopes" />
            <SelectField
                v-if="groups.length && scope !== 'projects'"
                v-model="group"
                :label="t('agent.library.group')"
                :options="options"
                truncate
            />
        </div>
        <InlineNotice v-if="error" tone="warning" role="alert">{{ t(`agent.chat.${error}`) }}</InlineNotice>
        <div ref="list" class="results" :style="{ '--rows': rows }">
            <p v-if="!results.length && !tasks.length" class="empty" role="status">{{ t('agent.library.empty') }}</p>
            <section v-for="item in results" :key="item.id" :aria-label="item.title" class="entry">
                <form
                    v-if="editing?.id === item.id"
                    @submit.prevent="apply(item, { action: 'edit', title, group: groupName })"
                >
                    <TextField v-model="title" :label="t('agent.library.title')" maxlength="120" />
                    <TextField v-model="groupName" :label="t('agent.library.group')" :list="groupList" maxlength="40" />
                    <datalist :id="groupList"><option v-for="name in groups" :key="name" :value="name" /></datalist>
                    <div class="buttons">
                        <Button size="sm" :disabled="state.managing" @click="editing = undefined">{{
                            t('common.cancel')
                        }}</Button>
                        <Button
                            size="sm"
                            type="submit"
                            variant="primary"
                            :loading="state.managing"
                            :disabled="!title.trim()"
                            >{{ t('common.save') }}</Button
                        >
                    </div>
                </form>
                <template v-else>
                    <button
                        class="open-chat"
                        type="button"
                        :aria-current="item.id === state.current || undefined"
                        :disabled="state.managing"
                        @click="select(item)"
                    >
                        <span :title="item.title">{{ item.title || t('agent.chat.untitled') }}</span>
                        <small>
                            <span v-if="state.running.has(item.id)">{{ t('agent.chat.receiving') }}</span>
                            <span v-if="state.unread.has(item.id)">{{ t('agent.library.unread') }}</span>
                            <span v-if="chat.hasDraft(item.id)">{{ t('agent.library.draft') }}</span>
                            <span>{{
                                [item.group, item.profile?.model, formatDateTime(new Date(item.updated).toISOString())]
                                    .filter(Boolean)
                                    .join(' · ')
                            }}</span>
                        </small>
                    </button>
                    <div v-if="!state.running.has(item.id)" class="buttons">
                        <IconButton
                            size="sm"
                            :icon="ZhijianIcons.PencilIcon"
                            :label="t('common.edit')"
                            :title="t('common.edit')"
                            :disabled="state.managing || chat.temporary(item.id)"
                            @click="edit(item)"
                        />
                        <IconButton
                            size="sm"
                            :icon="item.archived ? ZhijianIcons.ResetIcon : ZhijianIcons.ArchiveIcon"
                            :label="t(item.archived ? 'common.restore' : 'agent.library.archive')"
                            :title="t(item.archived ? 'common.restore' : 'agent.library.archive')"
                            :disabled="state.managing || chat.temporary(item.id)"
                            @click="apply(item, { action: item.archived ? 'restore' : 'archive' })"
                        />
                        <IconButton
                            size="sm"
                            :icon="ZhijianIcons.TrashIcon"
                            :label="t('agent.library.delete')"
                            :title="t('agent.library.delete')"
                            :disabled="state.managing"
                            @click="deleting = item"
                        />
                    </div>
                </template>
            </section>
            <section v-if="tasks.length" class="projects" :aria-label="t('agent.work.history')">
                <p>{{ t('agent.work.history') }}</p>
                <div v-for="task in tasks" :key="task.id" class="entry">
                    <button class="open-chat" type="button" :disabled="state.managing" @click="openProject(task)">
                        <span :title="task.objective">{{ task.objective }}</span>
                        <small
                            ><span
                                >{{ projectDirectoryLabel(task.directory) }} ·
                                {{ t(`agent.work.status.${task.status}`) }}</span
                            ></small
                        >
                    </button>
                </div>
                <Button
                    v-if="query.trim() ? more.length : projects?.more.value.length"
                    variant="ghost"
                    @click="older"
                    >{{ t('agent.work.older') }}</Button
                >
            </section>
        </div>
        <ConfirmDialog
            v-if="deleting"
            :open="true"
            :title="t('agent.library.delete')"
            :busy="state.managing"
            :description="t('agent.library.deleteHint', { title: deleting.title || t('agent.chat.untitled') })"
            :confirm-label="t('common.confirmDelete')"
            :cancel-label="t('common.cancel')"
            :close-label="t('common.closeDialog')"
            @update:open="deleting = undefined"
            @confirm="apply(deleting, { action: 'delete' })"
        />
    </Dialog>
</template>

<style scoped>
.chat-library {
    max-inline-size: 40rem;
}
.filters,
.entry,
.buttons {
    display: flex;
    align-items: center;
    gap: var(--zj-space-xs);
}
.filters {
    flex-wrap: wrap;
    justify-content: space-between;
    gap: var(--zj-space-sm);
    margin-block: var(--zj-space-md);
}
.filters :deep(.zj-field) {
    inline-size: min(100%, 12rem);
}
.filters :deep(.zj-field-label) {
    position: absolute;
    clip-path: inset(50%);
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
}
.results {
    --limit: min(48dvh, 24rem);
    min-block-size: min(var(--limit), max(1, var(--rows)) * 4rem);
    max-block-size: var(--limit);
    overflow: auto;
    overscroll-behavior: contain;
    border-block-start: 1px solid var(--zj-border);
    padding-block-start: var(--zj-space-sm);
}
.entry {
    padding: var(--zj-space-sm) var(--zj-space-md);
    border-radius: var(--zj-radius);
}
.entry:hover {
    background: var(--zj-row-hover);
}
.entry:has([aria-current='true']) {
    background: var(--zj-control-track);
}
.open-chat {
    display: grid;
    gap: var(--zj-space-xs);
    flex: 1;
    min-inline-size: 0;
    text-align: start;
    background: transparent;
    color: var(--zj-ink);
    border: 0;
    font: inherit;
    font-size: var(--zj-text-body);
    padding: 0;
    border-radius: var(--zj-control-radius-inner);
}
.open-chat span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
small,
p {
    color: var(--zj-heading-muted);
    font-size: var(--zj-text-caption);
}
small {
    display: flex;
    gap: var(--zj-space-sm);
    min-inline-size: 0;
}
small span:not(:last-child) {
    flex: none;
    color: var(--zj-ink);
}
.empty {
    margin: var(--zj-space-xl) 0;
    text-align: center;
}
.projects p {
    margin: var(--zj-space-sm) var(--zj-space-md);
}
form {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr));
    gap: var(--zj-space-md);
    flex: 1;
    min-inline-size: 0;
}
form .buttons {
    grid-column: 1 / -1;
    justify-self: end;
}
</style>
