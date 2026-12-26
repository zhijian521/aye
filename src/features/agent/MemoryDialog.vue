<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import type { AgentMemory, MemoryAction, MemoryEntry, MemoryGrant } from '../../contracts/agent-memory'
import type { AgentAccount, Service } from '../../contracts/agent-provider'
import type { AgentProject } from '../../contracts/agent-projects'
import { t } from '../../localization'
import { Button, Checkbox, Dialog, SearchField, SelectField, Switch, TextareaField, ZhijianIcons } from '../../ui'
import { projectDirectoryLabel } from './project-directory'

const props = defineProps<{
    api: AgentMemory
    account: AgentAccount | null
    settings: boolean
    projects: AgentProject[]
    project?: AgentProject
    service?: Service
    source?: string
}>()
const open = ref(false)
const busy = ref(false)
const failed = ref(false)
const entries = ref<MemoryEntry[]>([])
const query = ref('')
const selected = ref<string[]>([])
const pending = ref<string[]>([])
const editor = ref<MemoryEntry | 'new'>()
const deleting = ref('')
const text = ref('')
const scope = ref('')
const form = useTemplateRef('form')
const options = computed(() => [
    { value: '', label: t('agent.memory.personal') },
    ...props.projects.map((p) => ({ value: p.id, label: projectDirectoryLabel(p.path) })),
])
const scopeName = (entry: MemoryEntry) =>
    entry.directory ? projectDirectoryLabel(entry.directory) : t('agent.memory.personal')
const visible = computed(() => {
    const term = query.value.trim().toLowerCase()
    return entries.value.filter(
        (entry) =>
            (props.settings || (entry.projectId ?? '') === (props.project?.id ?? '')) &&
            [entry.text, scopeName(entry)].some((value) => value.toLowerCase().includes(term)),
    )
})
const canSelect = computed(() => !props.settings && !!props.service)
async function run(action: MemoryAction) {
    if (busy.value) return
    failed.value = false
    busy.value = true
    try {
        const list = await props.api(props.account, action)
        entries.value = list
        const active = new Set(list.filter((entry) => entry.enabled).map((entry) => entry.revision))
        pending.value = pending.value.filter((id) => active.has(id))
        selected.value = selected.value.filter((id) => active.has(id))
        deleting.value = ''
        if (action.type !== 'list') editor.value = undefined
        if (action.type === 'add') query.value = ''
    } catch {
        failed.value = true
    } finally {
        busy.value = false
    }
}
function edit(entry?: MemoryEntry, initial = '') {
    deleting.value = ''
    editor.value = entry ?? 'new'
    text.value = entry?.text ?? initial
    scope.value = entry?.projectId ?? props.project?.id ?? ''
    void nextTick(() => form.value?.querySelector('textarea')?.focus())
}
function save() {
    const entry = editor.value
    if (!entry || !text.value.trim() || text.value.length > 600) return
    void run(
        entry === 'new'
            ? {
                  type: 'add',
                  text: text.value.trim(),
                  projectId: scope.value || undefined,
                  source: props.source || undefined,
              }
            : { type: 'edit', revision: entry.revision, text: text.value.trim(), enabled: entry.enabled },
    )
}
function show(initial?: string) {
    open.value = true
    editor.value = undefined
    query.value = deleting.value = ''
    pending.value = [...selected.value]
    entries.value = []
    if (initial) {
        edit(undefined, initial)
        return
    }
    void run({ type: 'list' })
}
function take(): MemoryGrant | undefined {
    const service = props.service
    if (!service || !selected.value.length || props.settings) return
    const revisions = [...selected.value]
    selected.value = []
    return { providerId: service.id, baseUrl: service.baseUrl, version: service.version, revisions }
}
function cancelEdit() {
    editor.value = undefined
    if (!entries.value.length) void run({ type: 'list' })
}
function confirmSelection() {
    selected.value = [...pending.value]
    open.value = false
}
function toggle(id: string, value: boolean) {
    pending.value = value ? [...pending.value, id] : pending.value.filter((rev) => rev !== id)
}
defineExpose({ show, take, count: computed(() => selected.value.length) })
</script>

<template>
    <Dialog
        v-if="open"
        v-model:open="open"
        :title="t('agent.memory.title')"
        :close-label="t('common.closeDialog')"
        :dismissible="!busy"
        size="md"
    >
        <template #icon><ZhijianIcons.BookOpenIcon class="zj-icon" /></template>
        <div class="memory">
            <form v-if="editor" ref="form" class="memory" @submit.prevent="save">
                <SelectField
                    v-if="settings && editor === 'new'"
                    v-model="scope"
                    :label="t('agent.memory.scope')"
                    :options="options"
                    :disabled="busy"
                    truncate
                />
                <p v-else>
                    {{
                        editor === 'new'
                            ? project
                                ? projectDirectoryLabel(project.path)
                                : t('agent.memory.personal')
                            : scopeName(editor)
                    }}
                </p>
                <TextareaField
                    v-model="text"
                    :rows="5"
                    :label="t('agent.memory.content')"
                    :description="text.length + ' / 600'"
                    :disabled="busy"
                    maxlength="600"
                    required
                />
            </form>
            <template v-else>
                <p v-if="canSelect && service" class="destination">
                    {{ t('agent.memory.destination', { name: service.name }) }} · {{ service.baseUrl }}
                </p>
                <div class="tools">
                    <SearchField v-model="query" :label="t('common.search')" :placeholder="t('agent.memory.search')" />
                    <Button size="sm" :disabled="busy" @click="edit()">{{ t('agent.memory.new') }}</Button>
                </div>
                <p v-if="!visible.length && !failed" class="empty">
                    {{ t(busy ? 'common.loading' : query ? 'common.noData' : 'agent.memory.empty') }}
                </p>
                <article v-for="entry in visible" :key="entry.revision">
                    <p class="meta">
                        {{ scopeName(entry) }} ·
                        {{
                            entry.sourceMissing
                                ? t('agent.memory.missing')
                                : entry.source
                                  ? t('agent.memory.source', { id: entry.source.slice(0, 8) })
                                  : t('agent.memory.manual')
                        }}
                    </p>
                    <p class="body" :class="{ inactive: !entry.enabled }">{{ entry.text }}</p>
                    <div class="actions">
                        <template v-if="deleting === entry.revision">
                            <Button variant="ghost" size="sm" :disabled="busy" @click="deleting = ''">{{
                                t('common.cancel')
                            }}</Button>
                            <Button
                                size="sm"
                                :disabled="busy"
                                @click="run({ type: 'delete', revision: entry.revision })"
                                >{{ t('common.confirmDelete') }}</Button
                            >
                        </template>
                        <template v-else>
                            <Checkbox
                                v-if="canSelect && entry.enabled"
                                size="sm"
                                :model-value="pending.includes(entry.revision)"
                                :label="t('agent.memory.use')"
                                :disabled="busy || (pending.length >= 8 && !pending.includes(entry.revision))"
                                @update:model-value="toggle(entry.revision, $event)"
                            />
                            <Switch
                                v-else
                                :label="t('agent.memory.enabled')"
                                :model-value="entry.enabled"
                                :disabled="busy"
                                @update:model-value="
                                    run({ type: 'edit', revision: entry.revision, text: entry.text, enabled: $event })
                                "
                            />
                            <Button variant="ghost" size="sm" :disabled="busy" @click="edit(entry)">{{
                                t('common.edit')
                            }}</Button>
                            <Button variant="ghost" size="sm" :disabled="busy" @click="deleting = entry.revision">{{
                                t('common.remove')
                            }}</Button>
                        </template>
                    </div>
                </article>
            </template>
            <p v-if="failed" role="alert">{{ t('agent.memory.failed') }}</p>
        </div>
        <template #footer>
            <template v-if="editor">
                <Button variant="ghost" :disabled="busy" @click="cancelEdit">{{ t('common.cancel') }}</Button>
                <Button :disabled="busy || !text.trim() || text.length > 600" @click="save">{{
                    t('common.save')
                }}</Button>
            </template>
            <template v-else-if="canSelect">
                <Button v-if="pending.length" variant="ghost" :disabled="busy" @click="pending = []">{{
                    t('common.clear')
                }}</Button>
                <Button :disabled="busy || failed" @click="confirmSelection">{{
                    pending.length ? t('agent.memory.count', { count: pending.length }) : t('common.confirm')
                }}</Button>
            </template>
            <Button v-else :disabled="busy" @click="open = false">{{ t('common.close') }}</Button>
        </template>
    </Dialog>
</template>
<style scoped>
.memory,
article {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--zj-space-md);
}
.tools,
.actions {
    display: flex;
    align-items: center;
    gap: var(--zj-space-sm);
    justify-content: flex-end;
}
.tools > :first-child {
    flex: 1;
    min-inline-size: 0;
}
.actions label {
    margin-inline-end: auto;
}
article {
    background: var(--zj-control-track);
    border-radius: var(--zj-radius);
    padding: var(--zj-space-md);
    gap: var(--zj-space-sm);
}
p {
    margin: 0;
    font-size: var(--zj-text-control);
    color: var(--zj-muted);
    overflow-wrap: anywhere;
    line-height: 1.6;
}
.body {
    font-size: var(--zj-text-body);
    color: var(--zj-ink);
    white-space: pre-wrap;
    user-select: text;
}
.inactive {
    color: var(--zj-muted);
}
.meta {
    font-size: var(--zj-text-caption);
}
.empty {
    text-align: center;
    padding: var(--zj-space-xl);
}
[role='alert'] {
    color: var(--zj-status-danger-ink);
}
</style>
