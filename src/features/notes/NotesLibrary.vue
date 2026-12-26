<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue'
import type { NotesEntry } from '../../contracts/notes'
import { documentTreeToggleLabel, t } from '../../localization'
import {
    Button,
    ContextMenu,
    DocumentTree,
    IconButton,
    LoadingState,
    SearchField,
    SegmentedControl,
    ZhijianIcons as I,
    vTooltip,
} from '../../ui'
import type { ContextMenuItem, DocumentNode } from '../../ui'
import { compareNotes, descendants, normalizedTitle } from './notes-data'
import type { NotesWorkspace } from './notes-workspace'

const NotesOutline = defineAsyncComponent(() => import('./NotesOutline.vue'))
const props = defineProps<{ workspace: NotesWorkspace; source?: string; locked: boolean; busy: boolean }>()
const emit = defineEmits<{
    navigate: [created?: boolean]
    action: [id: string, item?: NotesEntry]
    jump: [line: number, index: number]
}>()
const ws = props.workspace
const { selected, expanded, query, loading, error, current, live, byId, favoritesOpen } = ws
const mode = ref('files')
const tree = useTemplateRef('tree')
const menu = useTemplateRef('menu')
const message = ref('')
const search = computed(() => query.value.trim().toLocaleLowerCase())
const favorites = computed(() => live.value.filter((item) => item.favorite).sort(compareNotes))
const tabs = computed(() => [
    { value: 'files', label: t('notes.files') },
    { value: 'outline', label: t('notes.outline') },
])
const edit = shallowRef<{ id: string; parentId: string | null; kind: NotesEntry['kind']; original?: NotesEntry }>()
const editError = ref('')
const pending = ref(false)
const newId = 'new-entry'
const unavailable = computed(() => props.busy || !!loading.value || !!error.value || !!edit.value)
const newLabel = computed(() =>
    t('notes.newAt', { title: byId.value.get(ws.destination.value ?? '')?.title ?? t('notes.root') }),
)

function errorText(cause: unknown) {
    return cause instanceof Error ? cause.message : t('todos.operationFailed')
}
function isLocked(item: NotesEntry) {
    return item.hash && ws.protectedHashes.value.get(item.hash)
}
function nodeIcon(item: NotesEntry) {
    return isLocked(item) ? I.LockIcon : undefined
}
const nodes = computed<DocumentNode[]>(() => {
    if (search.value)
        return live.value
            .filter((item) => item.title.toLocaleLowerCase().includes(search.value))
            .sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'))
            .map((item) => ({
                id: item.id,
                label: item.title,
                kind: 'document',
                icon: item.kind === 'folder' ? I.FolderIcon : nodeIcon(item),
                description:
                    ws
                        .paths(item.parentId)
                        .map((p) => p.title)
                        .join(' / ') || t('notes.root'),
            }))
    function decorate(items: readonly DocumentNode[], parentId: string | null): DocumentNode[] {
        const result: DocumentNode[] = items.map((node) => ({
            ...node,
            icon: nodeIcon(byId.value.get(node.id)!),
            children: node.kind === 'folder' ? decorate(node.children ?? [], node.id) : undefined,
        }))
        const creating = edit.value
        if (creating?.id === newId && creating.parentId === parentId)
            result.unshift({
                id: newId,
                kind: creating.kind,
                label: creating.kind === 'folder' ? t('notes.newFolder') : t('notes.untitled'),
            })
        return result
    }
    return decorate(ws.tree.value, null)
})

function reveal(id: string, inside = false) {
    query.value = ''
    mode.value = 'files'
    const item = byId.value.get(id)
    const parents = ws.paths(inside ? id : (item?.parentId ?? null))
    expanded.value = [...new Set([...expanded.value, ...parents.map((parent) => parent.id)])]
    void nextTick(() => tree.value?.focusNode(id))
}

function open(id: string) {
    const item = byId.value.get(id)
    if (!item || edit.value) return
    if (item.kind === 'folder') return reveal(id, true)
    ws.show(item)
    void nextTick(() => tree.value?.focusNode(id))
    emit('navigate')
}

function begin(kind: NotesEntry['kind'], parentId: string | null, original?: NotesEntry) {
    if (unavailable.value) return
    message.value = editError.value = ''
    query.value = ''
    mode.value = 'files'
    expanded.value = [...new Set([...expanded.value, ...ws.paths(parentId).map((item) => item.id)])]
    edit.value = { id: original?.id ?? newId, parentId, kind, original }
}

function rename(id: string) {
    const item = byId.value.get(id)
    if (item) begin(item.kind, item.parentId, item)
}
function cancelEdit() {
    if (pending.value) return
    const id = edit.value?.original?.id ?? edit.value?.parentId ?? selected.value
    edit.value = undefined
    void nextTick(() => tree.value?.focusNode(id))
}
async function commit(input: string) {
    const editing = edit.value
    if (!editing || pending.value) return
    pending.value = true
    const { original, kind, parentId } = editing
    try {
        const title = normalizedTitle(input)
        if (live.value.some((item) => item.id !== original?.id && item.parentId === parentId && item.title === title))
            throw new Error(t('notes.duplicateTitle'))
        if (original) {
            const latest = live.value.find((item) => item.id === original.id)
            if (!latest || latest.title !== original.title || latest.parentId !== parentId)
                throw new Error(t('notes.renamedElsewhere'))
            await ws.change(latest, { title })
            edit.value = undefined
            reveal(latest.id)
        } else {
            const created = await ws.create(kind, title, parentId, '', kind === 'document')
            edit.value = undefined
            reveal(created.id, kind === 'folder')
            if (kind === 'document') emit('navigate', true)
        }
    } catch (cause) {
        editError.value = errorText(cause)
    } finally {
        pending.value = false
    }
}

function expand(id: string, open: boolean) {
    query.value = ''
    const folders = id ? [byId.value.get(id)!, ...descendants(live.value, id)] : live.value
    const ids = new Set(folders.filter((item) => item.kind === 'folder').map((item) => item.id))
    expanded.value = open ? [...new Set([...expanded.value, ...ids])] : expanded.value.filter((key) => !ids.has(key))
    if (!id) favoritesOpen.value = open
    else reveal(id)
}
function siblings(item: NotesEntry) {
    return live.value.filter((n) => n.parentId === item.parentId).sort(compareNotes)
}
function newItems(parentId: string | null): ContextMenuItem[] {
    return [
        { id: 'document', label: t('notes.newDoc'), icon: I.FilePlusIcon },
        { id: 'folder', label: t(parentId ? 'notes.newSubfolder' : 'notes.newFolder'), icon: I.FolderPlusIcon },
    ]
}

let menuParent: string | null = null
function addMenu(event: MouseEvent, parentId: string | null) {
    menuParent = parentId
    void menu.value?.show(event, 'create', newItems(parentId))
}
function libraryMenu(event: MouseEvent) {
    const items: ContextMenuItem[] = [
        { id: 'import', label: t('notes.importMarkdown'), icon: I.UploadIcon },
        { id: 'backup', label: t('notes.backup'), icon: I.DownloadIcon },
        { id: 'restore', label: t('notes.restoreBackup'), icon: I.UploadIcon },
        { id: 'drafts', label: t('notes.drafts'), icon: I.FileTextIcon, divider: true },
        { id: 'trash', label: t('notes.trash'), icon: I.ArchiveIcon },
    ]
    if (ws.sync.session.value)
        items.push({
            id: 'sync',
            label: t(ws.sync.conflict.value ? 'notes.resolveSync' : 'notes.syncNow'),
            icon: I.RefreshIcon,
            divider: true,
        })
    void menu.value?.show(event, 'library', items)
}
function rootMenu(event: MouseEvent) {
    if (unavailable.value) return
    void menu.value?.show(event, 'root', [
        ...newItems(null),
        { id: 'importRoot', label: t('notes.importMarkdown'), icon: I.UploadIcon },
        { id: 'root', label: t('notes.root'), icon: I.HomeIcon, divider: true },
        { id: 'expand', label: t('notes.expandAll'), icon: I.FolderOpenIcon },
        { id: 'collapse', label: t('notes.collapseAll'), icon: I.CollapseIcon },
        { id: 'sort', label: t('notes.sortName'), icon: I.ListIcon },
        { id: 'trash', label: t('notes.trash'), icon: I.ArchiveIcon, divider: true },
    ])
}

function context(node: Pick<DocumentNode, 'id'>, event: MouseEvent | KeyboardEvent) {
    const item = byId.value.get(node.id)
    if (!item || unavailable.value) return
    const folder = item.kind === 'folder'
    const locked = isLocked(item)
    const actions: ContextMenuItem[] = folder
        ? [
              ...newItems(item.id),
              { id: 'view', label: t('notes.openFolder'), icon: I.FolderOpenIcon },
              { id: 'expand', label: t('notes.expandBranch'), icon: I.ChevronDownIcon },
              { id: 'collapse', label: t('notes.collapseBranch'), icon: I.CollapseIcon },
              { id: 'sort', label: t('notes.sortName'), icon: I.ListIcon },
          ]
        : [
              {
                  id: 'open',
                  label: t(
                      locked && (selected.value !== item.id || props.locked) ? 'notes.unlockOpen' : 'notes.openNote',
                  ),
                  icon: locked ? I.LockIcon : I.FileTextIcon,
              },
              { id: 'favorite', label: t(item.favorite ? 'notes.unfavorite' : 'notes.favorite'), icon: I.StarIcon },
          ]
    if (search.value || item.favorite) actions.push({ id: 'reveal', label: t('notes.reveal'), icon: I.TargetIcon })
    actions.push(
        { id: 'rename', label: t('notes.rename'), shortcut: 'F2', icon: I.PencilIcon, divider: true },
        { id: 'move', label: t('notes.move'), icon: I.FolderIcon },
    )
    const list = siblings(item)
    const index = list.indexOf(item)
    if (index > 0) actions.push({ id: 'up', label: t('notes.moveUp'), icon: I.ArrowUpIcon })
    if (index + 1 < list.length) actions.push({ id: 'down', label: t('notes.moveDown'), icon: I.ArrowDownIcon })
    if (locked) {
        actions.push(
            { id: 'change', label: t('notes.changePassword'), icon: I.PencilIcon, divider: true },
            { id: 'remove', label: t('notes.removePassword'), icon: I.ShieldCheckIcon },
        )
        if (selected.value === item.id && props.source !== undefined)
            actions.push({ id: 'export', label: t('notes.exportMarkdown'), icon: I.DownloadIcon })
    } else if (!folder && locked === false) {
        actions.push(
            { id: 'plan', label: t('habits.fromNote'), icon: I.TargetIcon, divider: true },
            { id: 'copy', label: t('notes.duplicate'), icon: I.FilePlusIcon },
            { id: 'set', label: t('notes.encrypt'), icon: I.LockIcon },
            { id: 'export', label: t('notes.exportMarkdown'), icon: I.DownloadIcon },
        )
    }
    actions.push({
        id: 'delete',
        label: t('notes.trashAction'),
        icon: I.TrashIcon,
        shortcut: 'Del',
        danger: true,
        divider: true,
    })
    void menu.value?.show(event, item.id, actions)
}

async function choose(id: string, action: string) {
    if (id === 'library') return emit('action', action)
    const item = live.value.find((n) => n.id === id)
    if (id !== 'root' && id !== 'create' && !item) return
    const parent = id === 'create' ? menuParent : (item?.id ?? null)
    message.value = ''
    try {
        if (action === 'folder' || action === 'document') {
            if (parent && !live.value.some((entry) => entry.id === parent && entry.kind === 'folder'))
                throw new Error(t('notes.folderGone'))
            begin(action, parent)
        } else if (action === 'collapse' || action === 'expand') expand(item?.id ?? '', action === 'expand')
        else if (action === 'sort') await ws.position(parent)
        else if (action === 'rename') rename(id)
        else if (action === 'reveal') reveal(id)
        else if (action === 'open') open(id)
        else if (action === 'favorite' && item) await ws.change(item, { favorite: !item.favorite })
        else if (action === 'view' && item) {
            ws.show(item)
            emit('navigate')
        } else if (action === 'root') {
            selected.value = query.value = ''
            emit('navigate')
        } else if ((action === 'up' || action === 'down') && item) {
            const list = siblings(item)
            const anchor = list[list.indexOf(item) + (action === 'up' ? -1 : 1)]
            if (anchor) await ws.position(item.parentId, { id, anchor: anchor.id, after: action === 'down' })
            reveal(id)
        } else emit('action', action, item)
    } catch (cause) {
        message.value = errorText(cause)
    }
}

watch([mode, search, loading], () => menu.value?.close())
watch(live, (items) => {
    const state = edit.value
    if (
        state &&
        !pending.value &&
        ((state.original && !items.some((n) => n.id === state.id && n.parentId === state.parentId)) ||
            (state.parentId && !items.some((n) => n.id === state.parentId)))
    )
        cancelEdit()
})
</script>

<template>
    <section class="notes-library" :aria-label="t('notes.library')">
        <header class="library-header">
            <div class="library-heading">
                <SegmentedControl v-model="mode" :options="tabs" :label="t('notes.directory')" :disabled="!!edit" />
                <div v-if="edit" class="library-actions">
                    <IconButton
                        :label="t('notes.cancelEdit')"
                        :icon="I.CloseIcon"
                        size="sm"
                        :disabled="pending"
                        @click="cancelEdit"
                    />
                </div>
                <div v-else-if="mode === 'files'" class="library-actions">
                    <IconButton
                        v-tooltip:bottom="t('notes.locate')"
                        :icon="I.TargetIcon"
                        :label="t('notes.locate')"
                        size="sm"
                        :disabled="!current"
                        @click="reveal(selected)"
                    />
                    <IconButton
                        v-tooltip:bottom="t('notes.collapseAll')"
                        :icon="I.CollapseIcon"
                        :label="t('notes.collapseAll')"
                        size="sm"
                        @click="expand('', false)"
                    />
                    <IconButton
                        v-tooltip:bottom="newLabel"
                        :icon="I.PlusIcon"
                        :label="newLabel"
                        size="sm"
                        :disabled="unavailable"
                        @click="addMenu($event, ws.destination.value)"
                    />
                </div>
            </div>
            <SearchField
                v-if="mode === 'files'"
                v-model="query"
                :label="t('notes.searchTitle')"
                :placeholder="t('notes.searchPlaceholder')"
                :inert="!!edit"
                :maxlength="80"
            />
            <p v-if="message" role="alert">{{ message }}</p>
            <p v-else-if="ws.sync.localLayout.value" role="status">{{ t('notes.layoutPending') }}</p>
        </header>
        <NotesOutline
            v-if="mode === 'outline'"
            :source="source"
            :locked="locked"
            @jump="(line, index) => emit('jump', line, index)"
        />
        <div v-else class="library-entries" @contextmenu.prevent="rootMenu">
            <LoadingState v-if="loading" :label="t('notes.loadingLibrary')" />
            <p v-else-if="error" class="tree-empty">{{ error }}</p>
            <template v-else>
                <div v-if="favorites.length && !search" class="favorites">
                    <button type="button" :aria-expanded="favoritesOpen" @click="favoritesOpen = !favoritesOpen">
                        <I.ChevronRightIcon class="zj-icon" aria-hidden="true" />{{ t('notes.favorites') }}
                    </button>
                    <template v-if="favoritesOpen">
                        <button
                            v-for="item in favorites"
                            :key="item.id"
                            type="button"
                            :title="item.title"
                            @click="open(item.id)"
                            @contextmenu.stop="context(item, $event)"
                            @keydown.shift.f10.prevent="context(item, $event)"
                            @keydown.f2.prevent="rename(item.id)"
                            @keydown.delete.prevent="!unavailable && choose(item.id, 'delete')"
                        >
                            <component :is="nodeIcon(item) ?? I.StarIcon" class="zj-icon" aria-hidden="true" /><span>{{
                                item.title
                            }}</span>
                        </button>
                    </template>
                </div>
                <DocumentTree
                    ref="tree"
                    explorer
                    class="library-tree"
                    :model-value="selected"
                    v-model:expanded="expanded"
                    :nodes="nodes"
                    :toggle-label="documentTreeToggleLabel"
                    :label="t('notes.tree')"
                    :empty-text="t(search ? 'notes.noMatchingTitles' : 'notes.emptyDirectory')"
                    :context-id="menu?.openedId"
                    :confirm-label="t('common.confirm')"
                    :editing-id="edit?.id"
                    :edit-label="t('notes.name')"
                    :edit-error="editError"
                    :pending="pending"
                    @open="open($event.id)"
                    @context="context"
                    @rename="rename($event.id)"
                    @remove="!unavailable && choose($event.id, 'delete')"
                    @commit="commit"
                    @cancel="cancelEdit"
                >
                    <template #actions="{ node }">
                        <IconButton
                            v-if="byId.get(node.id)?.kind === 'folder'"
                            :icon="I.PlusIcon"
                            size="sm"
                            :label="t('notes.newAt', { title: node.label })"
                            @click="addMenu($event, node.id)"
                        />
                        <IconButton
                            :icon="I.MoreHorizontalIcon"
                            size="sm"
                            :label="t('notes.moreFor', { title: node.label })"
                            @click="context(node, $event)"
                        />
                    </template>
                </DocumentTree>
            </template>
        </div>
        <Button
            class="library-manage"
            size="sm"
            variant="ghost"
            aria-haspopup="menu"
            :aria-expanded="menu?.openedId === 'library'"
            :disabled="busy || loading || !!edit"
            @click="libraryMenu"
        >
            <template #icon><I.SettingsIcon class="zj-icon" aria-hidden="true" /></template>
            {{ t('notes.actions') }}
            <I.ChevronDownIcon class="zj-icon" aria-hidden="true" />
        </Button>
        <ContextMenu ref="menu" @choose="choose" />
    </section>
</template>

<style scoped>
.notes-library {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
    block-size: 100%;
    min-inline-size: 0;
}
.library-header {
    display: grid;
    gap: 9px;
    padding: 10px;
    border-block-end: 1px solid var(--zj-border);
}
.library-heading,
.library-actions {
    display: flex;
    align-items: center;
}
.library-heading {
    justify-content: space-between;
    gap: 2px;
}
.library-heading :deep(.segment-face) {
    padding-inline: 5px;
    min-block-size: 24px;
    white-space: nowrap;
}
.library-heading :deep(.segmented-control) {
    flex-wrap: nowrap;
}
.library-actions {
    --zj-control-height-sm: 26px;
    margin-inline-start: auto;
}
.library-header :deep(.search-field) {
    height: 32px;
    --zj-inset-shadow: none;
    --zj-search-inset: var(--zj-search-quiet);
}
.library-entries {
    min-block-size: 0;
    overflow: auto;
    overscroll-behavior: contain;
    padding: 7px 8px 24px;
    user-select: none;
}
.library-tree {
    border: 0;
    padding: 0;
}
.library-tree :deep(.icon-button) {
    --zj-control-height-sm: 24px;
}
.favorites {
    padding-bottom: 6px;
    margin-bottom: 6px;
    border-bottom: 1px solid var(--zj-border);
}
.favorites button {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 6px 8px;
    width: 100%;
    background: none;
    border: 0;
    border-radius: 6px;
    font-size: var(--zj-text-control);
}
.favorites button[aria-expanded] {
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
}
.favorites button[aria-expanded='true'] svg {
    rotate: 90deg;
}
.favorites button:hover {
    background: var(--zj-row-hover);
}
.favorites span {
    white-space: nowrap;
    text-overflow: ellipsis;
    overflow: hidden;
}
.favorites svg {
    flex: none;
}
.library-header p,
.tree-empty {
    margin: 0;
    padding: 6px;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
}
.library-manage {
    margin: 6px 8px 8px;
    color: var(--zj-muted);
}
.library-manage svg:last-child {
    margin-inline-start: auto;
    rotate: 180deg;
}
</style>
