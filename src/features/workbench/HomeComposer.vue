<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'

import type { Bookmark } from '../../contracts/bookmarks'
import type { NotesEntry } from '../../contracts/notes'
import { t } from '../../localization'
import { Button, IconButton, InlineNotice, SelectField, SurfacePanel, ZhijianIcons } from '../../ui'
import type { Engine, HomeLauncher } from './home'
import bingIcon from './engines/bing.svg'
import duckDuckGoIcon from './engines/duckduckgo.svg'
import googleIcon from './engines/google.svg'

const props = defineProps<{
    launcher: HomeLauncher
    searchEngine: Engine
    notes: readonly NotesEntry[]
    bookmarks: readonly Bookmark[]
}>()
const emit = defineEmits<{ visit: [url: string]; openNote: [id: string] }>()
type Mode = 'search' | 'chat' | 'agent'
const mode = ref<Mode>('search')
const query = ref('')
const value = computed(() => query.value.trim())
const input = useTemplateRef<HTMLTextAreaElement>('input')
const root = useTemplateRef<HTMLElement>('root')
const resultsId = useId()
const showing = ref(false)
const highlighted = ref<string>()
const local = ref(false)
const resume = ref(false)
const error = ref('')
const engines = [
    { value: 'google', label: 'Google', url: 'https://www.google.com/search?q=', icon: googleIcon },
    { value: 'bing', label: 'Bing', url: 'https://www.bing.com/search?q=', icon: bingIcon },
    { value: 'duckduckgo', label: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=', icon: duckDuckGoIcon },
] as const
const engine = computed(() => engines.find((item) => item.value === props.searchEngine) ?? engines[0])
const sources = computed(() => [...engines, { value: 'local', label: t('home.local') }])
const development = computed(() => props.launcher.development)
const projectOptions = computed(() => [
    ...(development.value?.options ?? []),
    { value: 'choose', label: t('agent.projects.choose') },
])
const unavailable = computed(
    () => (mode.value === 'chat' && !props.launcher.chat) || (mode.value === 'agent' && !development.value),
)
const busy = computed(() => mode.value === 'agent' && !!development.value?.busy)
const placeholder = computed(() => {
    if (mode.value === 'agent') return t('home.agentHint')
    if (mode.value === 'chat') return t('home.chatHint')
    return t(local.value ? 'home.localHint' : 'home.searchPlaceholder')
})
const action = computed(() => {
    if (mode.value === 'chat') return t('home.openChat')
    if (mode.value === 'agent') return t('home.openProject')
    return t(local.value ? 'home.local' : 'home.openBrowser')
})

function changeMode(next: Mode) {
    showing.value = false
    error.value = ''
    mode.value = next
    if (next === 'agent') development.value?.load()
    if (next === 'search') suggest()
    void nextTick(() => input.value?.focus())
}

function changeEngine(id: string) {
    local.value = id === 'local'
    const next = engines.find((item) => item.value === id)
    if (next) props.launcher.setEngine(next.value)
    input.value?.focus()
    suggest()
}

defineExpose({
    focusLocal() {
        local.value = true
        changeMode('search')
        input.value?.select()
    },
})

function selectProject(id: string) {
    if (id === 'choose') void development.value?.choose()
    else development.value?.select(id)
}

function enter(target: 'chat' | 'agent') {
    showing.value = false
    if (mode.value !== target) changeMode(target)
    if (unavailable.value || busy.value) return
    if (target === 'chat') {
        if (!props.launcher.chat?.open(value.value, resume.value)) error.value = t('home.draftBusy')
        return
    }
    if (value.value.length > 2000) {
        error.value = t('home.objectiveLimit')
        return
    }
    const directory = development.value
    if (directory?.selected) directory.open(value.value)
    else void directory?.choose()
}

type Suggestion = {
    id: string
    label: string
    kind: string
    icon: typeof ZhijianIcons.SearchIcon
    image?: string
    run: () => void
}
const results = computed(() => {
    const rows: Suggestion[] = []
    if (!showing.value || !value.value || mode.value !== 'search') return rows
    const term = value.value.toLowerCase()
    const matches = (text: string) => text.toLowerCase().includes(term)
    if (!local.value) {
        const direct = /^https?:\/\//i.test(value.value) || /^[\w-]+(?:\.[\w-]+)+(?:[/:?#].*)?$/i.test(value.value)
        const url = direct
            ? /^https?:\/\//i.test(value.value)
                ? value.value
                : 'https://' + value.value
            : engine.value.url + encodeURIComponent(value.value)
        rows.push({
            id: 'web',
            label: value.value,
            kind: direct ? t('home.openBrowser') : engine.value.label,
            icon: ZhijianIcons.GlobeIcon,
            image: direct ? undefined : engine.value.icon,
            run: () => emit('visit', url),
        })
    }
    const groups: Suggestion[][] = [[], [], []]
    const [tasks, notes, links] = groups
    for (const project of props.launcher.projects) {
        if (tasks.length >= 3) break
        if (project.archived) continue
        for (const task of project.tasks) {
            if (!matches(task.title)) continue
            tasks.push({
                id: `task:${project.id}:${task.id}`,
                label: task.title,
                kind: t('nav.tasks'),
                icon: ZhijianIcons.ChecklistIcon,
                run: () => props.launcher.openTask({ projectId: project.id, taskId: task.id }),
            })
            if (tasks.length >= 3) break
        }
    }
    for (const note of props.notes) {
        if (matches(note.title))
            notes.push({
                id: `note:${note.id}`,
                label: note.title,
                kind: t('nav.notes'),
                icon: ZhijianIcons.NotebookIcon,
                run: () => emit('openNote', note.id),
            })
        if (notes.length >= 3) break
    }
    for (const link of props.bookmarks) {
        if (matches(link.title) || matches(link.url))
            links.push({
                id: `bookmark:${link.id}`,
                label: link.title,
                kind: t('home.bookmarks'),
                icon: ZhijianIcons.LibraryIcon,
                run: () => emit('visit', link.url),
            })
        if (links.length >= 3) break
    }
    for (let i = 0; i < 3; ++i) {
        for (const group of groups) if (group[i] && rows.length < (local.value ? 5 : 4)) rows.push(group[i])
    }
    if (!local.value && props.launcher.chat)
        rows.push({
            id: 'chat',
            label: t('home.openChat'),
            kind: '',
            icon: ZhijianIcons.RecentIcon,
            run: () => enter('chat'),
        })
    if (!local.value && development.value)
        rows.push({
            id: 'agent',
            label: t('home.openProject'),
            kind: '',
            icon: ZhijianIcons.AgentIcon,
            run: () => changeMode('agent'),
        })
    return rows
})

// 笔记和书签后台刷新时，键盘选择跟随条目，不跟随它在列表里的位置。
const cursor = computed(() => (highlighted.value ? results.value.findIndex((row) => row.id === highlighted.value) : 0))

function suggest() {
    highlighted.value = undefined
    showing.value = !!value.value && mode.value === 'search'
}
watch(
    query,
    () => {
        error.value = ''
        suggest()
    },
    { flush: 'sync' },
)

function onFocusOut(event: FocusEvent) {
    if (document.hasFocus() && !root.value?.contains(event.relatedTarget as Node | null)) showing.value = false
}

function submit() {
    if (mode.value !== 'search') return enter(mode.value)
    if (!showing.value) suggest()
    const item = results.value[cursor.value]
    if (!item) return input.value?.focus()
    showing.value = false
    item.run()
}

function keydown(event: KeyboardEvent) {
    if (event.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape' && showing.value) {
        event.stopPropagation()
        showing.value = false
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault()
        if (!event.repeat) submit()
    }
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && results.value.length) {
        event.preventDefault()
        const count = results.value.length
        const start = cursor.value < 0 && event.key === 'ArrowUp' ? 0 : cursor.value
        highlighted.value = results.value[(start + (event.key === 'ArrowDown' ? 1 : -1) + count) % count].id
        void nextTick(() => root.value?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }))
    }
}

function clearQuery() {
    query.value = ''
    input.value?.focus()
}

function runRow(row: (typeof results.value)[number]) {
    showing.value = false
    row.run()
}
</script>

<template>
    <div ref="root" class="home-composer" @focusout="onFocusOut">
        <form
            class="search-form"
            :role="mode === 'search' ? 'search' : 'group'"
            :aria-label="t('home.searchRegion')"
            @submit.prevent="submit"
        >
            <textarea
                ref="input"
                v-model="query"
                rows="1"
                :role="mode === 'search' ? 'searchbox' : undefined"
                :aria-label="mode === 'search' ? t('home.search') : placeholder"
                :placeholder="placeholder"
                maxlength="16000"
                :aria-controls="showing ? resultsId : undefined"
                :aria-activedescendant="results[cursor] ? resultsId + '-' + cursor : undefined"
                @keydown="keydown"
                @click="suggest"
            />
            <IconButton
                v-if="query"
                class="clear"
                size="sm"
                :label="t('common.clear')"
                :icon="ZhijianIcons.CloseIcon"
                @click="clearQuery"
            />
            <div class="toolbar">
                <div class="modes" role="group" :aria-label="t('home.inputMode')">
                    <IconButton
                        :icon="ZhijianIcons.SearchIcon"
                        :label="t('home.webMode')"
                        :aria-pressed="mode === 'search'"
                        @click="changeMode('search')"
                    />
                    <Button
                        variant="ghost"
                        class="chat-mode"
                        :aria-label="t('agent.chat.title')"
                        :aria-pressed="mode === 'chat'"
                        @click="changeMode('chat')"
                    >
                        <svg
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.7"
                            stroke-linejoin="round"
                            stroke-linecap="round"
                            aria-hidden="true"
                        >
                            <path
                                d="M4 20.5v-4a8 8 0 0 1-1.5-4.7A9.1 8.3 0 0 1 12 3.5a9.1 8.3 0 1 1-4.3 15.6Z"
                                fill="currentColor"
                                fill-opacity=".14"
                            />
                            <path d="M8 10.5h8m-8 3.4h5" />
                        </svg>
                    </Button>
                    <IconButton
                        :icon="ZhijianIcons.AgentIcon"
                        label="Agent"
                        :aria-pressed="mode === 'agent'"
                        @click="changeMode('agent')"
                    />
                </div>
                <div
                    v-if="!unavailable"
                    class="picker"
                    :class="{ 'engine-picker': mode === 'search' }"
                    @focusin="showing = false"
                >
                    <template v-if="mode === 'search'">
                        <img v-if="!local" class="engine-icon" :src="engine.icon" alt="" />
                        <span v-else class="engine-icon local-icon" aria-hidden="true"></span>
                        <SelectField
                            :label="t('settings.searchEngine')"
                            :options="sources"
                            truncate
                            :model-value="local ? 'local' : searchEngine"
                            @update:model-value="changeEngine"
                        />
                    </template>
                    <template v-else-if="mode === 'agent' && development">
                        <SelectField
                            v-if="development.options.length"
                            :label="t('agent.projects.savedProjects')"
                            :model-value="development.selected"
                            :options="projectOptions"
                            :disabled="busy"
                            truncate
                            @update:model-value="selectProject"
                        />
                        <Button v-else variant="ghost" :disabled="busy" @click="development.choose()">
                            {{ t(busy ? 'agent.projects.loading' : 'agent.projects.choose') }}
                        </Button>
                    </template>
                    <SelectField
                        v-else-if="launcher.chat?.current"
                        :label="t('agent.chat.title')"
                        :model-value="resume ? 'resume' : 'new'"
                        :options="[
                            { value: 'new', label: t('agent.chat.fresh') },
                            { value: 'resume', label: launcher.chat.current },
                        ]"
                        truncate
                        @update:model-value="resume = $event === 'resume'"
                    />
                    <span v-else class="fresh">{{ t('agent.chat.fresh') }}</span>
                </div>
                <Button
                    class="search-submit"
                    variant="primary"
                    type="submit"
                    :disabled="busy || unavailable"
                    :aria-label="action"
                    :title="action"
                >
                    <template #icon><ZhijianIcons.ArrowUpIcon class="zj-icon" aria-hidden="true" /></template>
                </Button>
            </div>
        </form>
        <SurfacePanel
            v-if="showing"
            :id="resultsId"
            class="results"
            :role="results.length ? 'listbox' : 'status'"
            :aria-label="t('home.results')"
        >
            <button
                v-for="(row, i) in results"
                :id="resultsId + '-' + i"
                :key="row.id"
                type="button"
                role="option"
                tabindex="-1"
                :aria-selected="i === cursor"
                @mousedown.prevent
                @click="runRow(row)"
            >
                <img v-if="row.image" class="engine-icon" :src="row.image" alt="" />
                <component v-else :is="row.icon" class="zj-icon" aria-hidden="true" />
                <span>{{ row.label }}</span><small>{{ row.kind }}</small>
            </button>
            <p v-if="!results.length">{{ t('home.noResults') }}</p>
        </SurfacePanel>
        <p v-if="unavailable" class="hint" role="status">
            {{ t(mode === 'chat' ? 'agent.chat.desktop' : 'agent.projects.desktop') }}
        </p>
        <InlineNotice v-else-if="error || (mode === 'agent' && development?.error)" tone="warning" role="alert">{{
            error || development?.error
        }}</InlineNotice>
    </div>
</template>

<style scoped>
.home-composer {
    position: relative;
    z-index: 2;
    inline-size: min(100%, 720px);
    text-align: start;
}
.search-form {
    display: grid;
    position: relative;
    gap: 10px;
    padding: 16px 14px 12px;
    border: 1px solid transparent;
    border-color: var(--zj-panel-edge, transparent);
    border-radius: calc(var(--zj-radius) + 10px);
    background-color: var(--aye-home-search, var(--zj-select-menu));
    box-shadow: var(--zj-panel-shadow, var(--zj-panel-raised-shadow));
}
.search-form:focus-within {
    outline: 2px solid var(--zj-outline-edge, var(--zj-focus));
}
textarea {
    field-sizing: content;
    resize: none;
    inline-size: 100%;
    min-inline-size: 0;
    min-block-size: 2.6em;
    max-block-size: 7em;
    padding: 2px 32px 2px 7px;
    border: 0;
    outline: none;
    font: inherit;
    font-size: var(--zj-text-section);
    line-height: 1.55;
    color: inherit;
    background: transparent;
    user-select: text;
}
textarea::placeholder {
    color: var(--zj-ui-muted);
}
.search-form .zj-button.clear {
    position: absolute;
    inset: 12px 14px auto auto;
}
.toolbar,
.modes {
    display: flex;
    align-items: center;
    gap: var(--zj-space-sm);
    min-inline-size: 0;
}
.modes {
    --mode-size: 34px;
    flex: none;
    gap: 3px;
    margin-inline-end: auto;
    padding: 3px;
    border-radius: var(--zj-radius);
    background: var(--zj-control-track);
    box-shadow: var(--zj-inset-shadow);
}
.modes .zj-button {
    --zj-button-label-offset: 0px;
    position: relative;
    inline-size: var(--mode-size);
    block-size: var(--mode-size);
    min-block-size: 0;
    padding: 0;
    border-radius: var(--zj-control-radius-inner);
    color: var(--zj-ui-muted);
}
.modes :deep(svg) {
    width: 17px;
    height: 17px;
}
.modes .zj-button[aria-pressed='false']:hover {
    color: var(--zj-ink);
    background: transparent;
}
.modes .zj-button[aria-pressed='true'] {
    color: var(--zj-control-selected-ink, var(--zj-ink));
    background-color: var(--zj-control-selected, var(--zj-button-secondary-surface));
    background-image: var(--zj-control-selected-light, var(--zj-button-secondary-light));
    box-shadow: var(--zj-control-selected-shadow, var(--zj-button-secondary-shadow));
}
.modes .zj-button:is(:hover, :focus-visible)::after {
    content: attr(aria-label);
    position: absolute;
    inset-block-end: calc(100% + 6px);
    padding: 4px 9px;
    border-radius: var(--zj-control-radius-inner);
    background: var(--zj-inverse-surface);
    color: var(--zj-inverse-ink);
    font-size: var(--zj-text-caption);
    white-space: nowrap;
    pointer-events: none;
}
.fresh {
    color: var(--zj-ui-muted);
    font-size: var(--zj-text-control);
}
.picker {
    display: flex;
    align-items: center;
    min-inline-size: 0;
    max-inline-size: min(43%, 16rem);
}
.picker :deep(.zj-field-label) {
    position: absolute;
    clip-path: inset(50%);
    width: 1px;
    height: 1px;
    overflow: hidden;
}
.toolbar .picker :deep(select.zj-field-control) {
    field-sizing: content;
    padding-inline: 9px 26px;
    background: transparent;
    box-shadow: none;
    border: 0;
    font-size: var(--zj-text-control);
}
.toolbar .picker :deep(select.zj-field-control:is(:hover, :focus-visible, :open)) {
    background-color: var(--zj-row-hover);
}
.engine-picker {
    position: relative;
}
.engine-icon {
    flex: none;
    inline-size: 17px;
    block-size: 17px;
}
.engine-picker .engine-icon {
    position: absolute;
    inset-inline-start: 10px;
    z-index: 1;
    pointer-events: none;
}
.engine-picker .local-icon,
.engine-picker :deep(option[value='local']::after) {
    mask: url('./engines/local.svg') center / contain no-repeat;
    background-color: var(--zj-button-primary-surface);
}
.toolbar .engine-picker :deep(select.zj-field-control) {
    padding-inline-start: 34px;
}
@supports (appearance: base-select) and selector(::picker(select)) {
    .engine-picker :deep(option) {
        justify-content: start;
        gap: 8px;
        padding-inline: 24px 12px;
        white-space: nowrap;
    }
    .engine-picker :deep(option[value='google']) {
        --engine-mark: url('./engines/google.svg');
    }
    .engine-picker :deep(option[value='bing']) {
        --engine-mark: url('./engines/bing.svg');
    }
    .engine-picker :deep(option[value='duckduckgo']) {
        --engine-mark: url('./engines/duckduckgo.svg');
    }
    .engine-picker :deep(option::after) {
        content: '';
        order: -1;
        flex: none;
        inline-size: 16px;
        block-size: 16px;
        background-image: var(--engine-mark, none);
        background-size: contain;
        background-repeat: no-repeat;
    }
}
.search-submit {
    --zj-button-label-offset: 0px;
    flex: none;
    inline-size: 37px;
    block-size: 37px;
    padding: 0;
    border-radius: 50%;
}
.search-submit .zj-icon {
    inline-size: 20px;
    block-size: 20px;
}
.results {
    --zj-panel-padding: 6px;
    --zj-panel-background: var(--zj-select-menu);
    --zj-panel-shadow: var(--zj-popup-shadow);
    position: absolute;
    inset: calc(100% + 7px) 0 auto;
    max-block-size: min(17rem, 42vh);
    overflow: auto;
}
.results button {
    display: flex;
    align-items: center;
    gap: 12px;
    inline-size: 100%;
    padding: 10px;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: start;
    border: 0;
    border-radius: var(--zj-control-radius-inner);
}
.results button[aria-selected='true'],
.results button:hover {
    background: var(--zj-row-hover);
}
.results span {
    flex: 1;
    white-space: nowrap;
    text-overflow: ellipsis;
    overflow: hidden;
}
.results small,
.results p,
.hint {
    color: var(--zj-ui-muted);
    font-size: var(--zj-text-caption);
}
.hint,
.results p {
    text-align: center;
    margin: 6px 0;
}
@media (height < 740px) {
    .search-form {
        padding-block: 12px 9px;
        gap: 6px;
    }
    .search-form textarea {
        min-block-size: 1.8em;
    }
}
@container workbench-home (width < 36rem) {
    .search-form {
        padding: 12px 10px 9px;
        gap: 5px;
    }
    .modes {
        --mode-size: 32px;
    }
    textarea {
        min-block-size: 2.15em;
    }
    .toolbar {
        gap: 4px;
    }
}
@media (min-width: 1600px) and (min-height: 900px) {
    .home-composer {
        inline-size: min(100%, 840px);
    }
}
@media (forced-colors: active) {
    .modes [aria-pressed='true'] {
        outline: 1px solid Highlight;
    }
}
</style>
