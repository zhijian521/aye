<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue'
import type { AgentExtensions, ExtensionAction, ExtensionEntry, ExtensionGrant } from '../../contracts/agent-extensions'
import type { AgentAccount, Service } from '../../contracts/agent-provider'
import { t } from '../../localization'
import { Button, Dialog, SegmentedControl, Switch, TextareaField, TextField, ZhijianIcons } from '../../ui'

const props = defineProps<{
    api: AgentExtensions
    account: AgentAccount | null
    service?: Service
    draft?: string
    settings: boolean
    external: boolean
}>()
const open = ref(false)
const tab = ref('skill')
const busy = ref(false)
const error = ref('')
const list = ref<ExtensionEntry[]>([])
const found = ref<ExtensionEntry[]>([])
const selected = ref<ExtensionEntry[]>([])
const directory = ref(false)
const resources = ref<File[]>([])
const matches = (entry: ExtensionEntry) =>
    entry.kind === 'skill' &&
    entry.name
        .toLowerCase()
        .split(/[\s，,、/]+/)
        .some((part) => part.length >= 2 && props.draft?.toLowerCase().includes(part))
const chosen = (entry: ExtensionEntry) => selected.value.some((e) => e.revision === entry.revision)

const deleting = ref('')
const editing = ref('')
const name = ref('')
const instructions = ref('')
const url = ref('')
const upload = useTemplateRef('upload')
const tabs = computed(() => [
    { value: 'skill', label: t('agent.ext.skills') },
    { value: 'mcp', label: t('agent.ext.mcp') },
])
const visible = computed(() => list.value.filter((item) => item.kind === tab.value && (props.settings || item.enabled)))
const title = (entry: ExtensionEntry) => (entry.kind === 'skill' ? entry.name : entry.tool.name)
const label = computed(() => selected.value.map(title).join(' · '))
const showMcp = computed(() => props.settings || props.external)
const valid = computed(
    () =>
        name.value.trim() && instructions.value.trim() && name.value.length <= 64 && instructions.value.length <= 16000,
)
function clearEditor() {
    editing.value = deleting.value = error.value = ''
    resources.value = []
    found.value = []
}
function edit(item?: ExtensionEntry) {
    clearEditor()
    editing.value = item?.revision ?? 'new'
    name.value = item?.kind === 'skill' ? item.name : ''
    instructions.value = item?.kind === 'skill' ? item.instructions : ''
    url.value = item?.kind === 'mcp' ? item.url : ''
}
async function change(action: ExtensionAction) {
    if (busy.value) return
    busy.value = true
    error.value = ''
    try {
        const entries = await props.api(props.account, action)
        if (action.type === 'discover') {
            found.value = entries
            if (!entries.length) error.value = t('agent.ext.emptyTools')
            return
        }
        list.value = entries
        if (selected.value.some((item) => !entries.some((e) => e.enabled && e.revision === item.revision)))
            selected.value = []
        clearEditor()
    } catch {
        error.value = t(action.type === 'discover' ? 'agent.ext.unreachable' : 'agent.ext.failed')
    } finally {
        busy.value = false
    }
}
function pick(folder: boolean) {
    const input = upload.value
    if (!input) return
    directory.value = folder
    input.webkitdirectory = folder
    input.accept = folder ? '' : '.md,text/markdown'
    input.click()
}
async function addResource(file: File) {
    busy.value = true
    error.value = ''
    try {
        const contents = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
        const next =
            instructions.value +
            '\n\n## ' +
            file.webkitRelativePath.split('/').slice(1).join('/') +
            '\n' +
            contents.trim()
        if (next.length > 16000 || next.includes('\0')) throw new Error()
        instructions.value = next
        resources.value = resources.value.filter((x) => x !== file)
    } catch {
        error.value = t('agent.ext.importError')
    } finally {
        busy.value = false
    }
}
async function importFile() {
    const input = upload.value
    if (!input?.files?.length) return
    const files = Array.from(input.files)
    const file = directory.value ? files.find((f) => /^[^/]+\/SKILL\.md$/i.test(f.webkitRelativePath)) : files[0]
    resources.value = []
    input.value = ''
    error.value = ''
    busy.value = true
    try {
        if (!file || file.size > 65536) throw new Error()
        const source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()).trim()
        const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source)
        const body = source.slice(header?.[0].length ?? 0).trim()
        if (!body || body.length > 16000) throw new Error()
        if (body.includes('\0')) throw new Error()
        if (directory.value)
            resources.value = files
                .filter(
                    (f) => f.size <= 65536 && /^[^/]+\/references\/[\p{L}\p{N} _-]+\.md$/iu.test(f.webkitRelativePath),
                )
                .slice(0, 16)
        instructions.value = body
        const imported = /^name:[ \t]*([^\r\n]+)/m
            .exec(header?.[1] ?? '')?.[1]
            .trim()
            .replace(/^['"]|['"]$/g, '')
        name.value = (imported || name.value || file.name.replace(/\.md$/i, '')).slice(0, 64)
    } catch {
        error.value = t('agent.ext.importError')
    } finally {
        busy.value = false
    }
}
function save(item?: ExtensionEntry) {
    const revision = editing.value === 'new' ? undefined : editing.value
    if (item?.kind === 'mcp') {
        void change({ type: 'save', revision, item: { kind: 'mcp', url: item.url, tool: item.tool } })
    } else if (valid.value) {
        void change({
            type: 'save',
            revision,
            item: { kind: 'skill', name: name.value.trim(), instructions: instructions.value.trim() },
        })
    }
}
function show() {
    clearEditor()
    tab.value = selected.value[0]?.kind === 'mcp' && showMcp.value ? 'mcp' : 'skill'
    list.value = []
    open.value = true
    void change({ type: 'list' })
}
function select(item?: ExtensionEntry) {
    const others = selected.value.filter((e) => e.revision !== item?.revision && e.kind === 'skill')
    const next = !item ? [] : chosen(item) ? others : item.kind === 'mcp' ? [item] : [...others, item]
    if (
        next.length > 4 ||
        next.map((e) => (e.kind === 'skill' ? e.instructions : '')).join('').length +
            next.slice(1).reduce((n, i) => n + title(i).length + 6, 0) >
            16000
    ) {
        error.value = t('agent.ext.capacity')
        return
    }
    selected.value = next
    error.value = ''
    if (!item || item.kind === 'mcp' || visible.value.length <= 1) open.value = false
}
function take(): ExtensionGrant | undefined {
    const [item, ...rest] = selected.value
    selected.value = []
    const service = props.service
    if (!item || !service || props.settings || (item.kind === 'mcp' && !props.external)) return
    return {
        ...(rest.length ? { additional: rest.map((e) => e.revision) } : {}),
        kind: item.kind,
        revision: item.revision,
        providerId: service.id,
        baseUrl: service.baseUrl,
        version: service.version,
    }
}
defineExpose({ show, take, label })
</script>
<template>
    <Dialog
        v-if="open"
        v-model:open="open"
        :title="t('agent.ext.title')"
        :close-label="t('common.closeDialog')"
        :dismissible="!busy"
    >
        <template #icon><ZhijianIcons.PackageIcon class="zj-icon" /></template>
        <div class="extensions">
            <template v-if="editing">
                <template v-if="tab === 'skill'">
                    <TextField v-model="name" :label="t('agent.ext.name')" maxlength="64" :disabled="busy" />
                    <TextareaField
                        v-model="instructions"
                        :label="t('agent.ext.instructions')"
                        :rows="7"
                        maxlength="16000"
                        :description="instructions.length + ' / 16000'"
                        :disabled="busy"
                    />
                    <div v-if="resources.length" class="actions">
                        <Button
                            v-for="file in resources"
                            :key="file.webkitRelativePath"
                            size="sm"
                            variant="ghost"
                            :disabled="busy"
                            @click="addResource(file)"
                            >+ {{ file.name }}</Button
                        >
                    </div>
                    <input ref="upload" type="file" hidden accept=".md,text/markdown" @change="importFile" />
                </template>
                <template v-else>
                    <TextField
                        v-model="url"
                        type="url"
                        :label="t('agent.ext.address')"
                        placeholder="http://127.0.0.1:8000/mcp"
                        :description="t('agent.ext.limit')"
                        :disabled="busy"
                        @update:model-value="found = []"
                    />
                    <article v-for="item in found" :key="title(item)">
                        <template v-if="item.kind === 'mcp'">
                            <div class="row">
                                <bdi>{{ item.tool.name }}</bdi>
                                <Button size="sm" :disabled="busy" @click="save(item)">{{ t('common.save') }}</Button>
                            </div>
                            <p>{{ item.tool.description }}</p>
                            <details>
                                <summary>{{ t('agent.ext.schema') }}</summary>
                                <pre>{{ JSON.stringify(item.tool.inputSchema, null, 2) }}</pre>
                            </details>
                        </template>
                    </article>
                </template>
            </template>
            <template v-else>
                <div class="row">
                    <SegmentedControl
                        v-if="showMcp"
                        v-model="tab"
                        :label="t('agent.ext.title')"
                        :options="tabs"
                        :disabled="busy"
                        @update:model-value="clearEditor"
                    />
                    <span v-else>{{ t('agent.ext.skills') }}</span>
                    <Button v-if="settings" size="sm" :disabled="busy" @click="edit()"
                        ><template #icon><ZhijianIcons.PlusIcon class="zj-icon" /></template
                        >{{ t(tab === 'skill' ? 'agent.ext.new' : 'agent.ext.connect') }}</Button
                    >
                </div>
                <p v-if="!settings && service">
                    {{ t('agent.memory.destination', { name: service.name }) }} · {{ service.baseUrl }}
                </p>
                <p v-if="tab === 'mcp'">{{ t('agent.ext.isolated') }}</p>
                <p v-else-if="!settings && visible.length">{{ t('agent.ext.disclosure') }}</p>
                <p v-if="!visible.length && !error" class="empty">
                    {{ t(busy ? 'common.loading' : settings ? 'agent.ext.empty' : 'agent.ext.setup') }}
                </p>
                <article v-for="item in visible" :key="item.revision" :class="{ active: chosen(item) }">
                    <div class="row">
                        <bdi
                            >{{ title(item) }}
                            <span v-if="!settings && matches(item)" class="suggested">{{
                                t('agent.ext.match')
                            }}</span></bdi
                        >
                        <Switch
                            v-if="settings"
                            :label="t('agent.memory.enabled')"
                            hide-label
                            :disabled="busy"
                            :model-value="item.enabled"
                            @update:model-value="change({ type: 'toggle', enabled: $event, revision: item.revision })"
                        />
                        <Button v-else size="sm" :disabled="!service || busy" @click="select(item)">{{
                            t(chosen(item) ? 'agent.ext.chosen' : 'agent.ext.use')
                        }}</Button>
                    </div>
                    <p v-if="item.kind === 'mcp'">{{ item.url }}</p>
                    <details>
                        <summary>
                            {{ t(item.kind === 'skill' ? 'agent.ext.instructions' : 'agent.ext.schema') }}
                        </summary>
                        <pre>{{
                            item.kind === 'skill'
                                ? item.instructions
                                : item.tool.description + '\n' + JSON.stringify(item.tool.inputSchema, null, 2)
                        }}</pre>
                    </details>
                    <div class="actions" v-if="settings">
                        <template v-if="deleting === item.revision">
                            <Button size="sm" variant="ghost" :disabled="busy" @click="deleting = ''">{{
                                t('common.cancel')
                            }}</Button>
                            <Button
                                size="sm"
                                :disabled="busy"
                                @click="change({ type: 'remove', revision: item.revision })"
                                >{{ t('common.confirmDelete') }}</Button
                            >
                        </template>
                        <template v-else>
                            <Button size="sm" variant="ghost" :disabled="busy" @click="edit(item)">{{
                                t('common.edit')
                            }}</Button>
                            <Button size="sm" variant="ghost" :disabled="busy" @click="deleting = item.revision">{{
                                t('common.remove')
                            }}</Button>
                        </template>
                    </div>
                </article>
            </template>
            <p v-if="error" role="alert">{{ error }}</p>
        </div>
        <template #footer>
            <div class="extension-footer">
                <template v-if="editing">
                    <Button
                        v-if="tab === 'skill'"
                        class="import"
                        variant="ghost"
                        :disabled="busy"
                        @click="pick(false)"
                        >{{ t('agent.ext.import') }}</Button
                    >
                    <Button v-if="tab === 'skill'" variant="ghost" :disabled="busy" @click="pick(true)">{{
                        t('agent.ext.folder')
                    }}</Button>
                    <Button variant="ghost" :disabled="busy" @click="clearEditor">{{ t('common.cancel') }}</Button>
                    <Button v-if="tab === 'skill'" variant="primary" :disabled="busy || !valid" @click="save()">{{
                        t('common.save')
                    }}</Button>
                    <Button
                        v-else
                        variant="primary"
                        :disabled="busy || !url.trim()"
                        @click="change({ type: 'discover', url: url.trim() })"
                        >{{ t('agent.ext.discover') }}</Button
                    >
                </template>
                <template v-else>
                    <Button v-if="selected.length" variant="ghost" @click="select()">{{ t('agent.ext.clear') }}</Button>
                    <Button :disabled="busy" @click="open = false">{{ t('common.close') }}</Button>
                </template>
            </div>
        </template>
    </Dialog>
</template>
<style scoped>
.actions {
    flex-wrap: wrap;
}
.suggested {
    color: var(--zj-accent);
    font-size: var(--zj-text-control);
}
.extensions,
article {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--zj-space-md);
    font-size: var(--zj-text-control);
    overflow-wrap: anywhere;
}
.row,
.extension-footer,
.actions {
    display: flex;
    align-items: center;
    gap: var(--zj-space-sm);
    justify-content: space-between;
}
.row > bdi {
    font-size: var(--zj-text-body);
}
.row > :last-child {
    flex: none;
}
.extension-footer,
.actions {
    justify-content: flex-end;
}
article {
    background: var(--zj-control-track);
    border-radius: var(--zj-radius);
    padding: var(--zj-space-md);
    gap: var(--zj-space-sm);
    border: 1px solid transparent;
}
.import {
    margin-inline-end: auto;
}
article.active {
    border-color: var(--zj-accent);
}
p,
pre {
    margin: 0;
    line-height: 1.6;
}
p,
summary {
    color: var(--zj-muted);
}
summary {
    cursor: pointer;
}
pre {
    font: inherit;
    line-height: 1.6;
    white-space: pre-wrap;
    max-block-size: 13rem;
    overflow: auto;
    user-select: text;
    margin-top: var(--zj-space-sm);
}
.empty {
    text-align: center;
    padding: var(--zj-space-xl);
}
[role='alert'] {
    color: var(--zj-status-danger-ink);
}
</style>
