<script setup lang="ts">
import { t } from '../../localization'
import { computed, ref, watch } from 'vue'
import { Button, Dialog, InlineNotice, SelectField } from '../../ui'
import type { NotesEntry } from '../../contracts/notes'
import type { NotesWorkspace } from './notes-workspace'
import type { NotesConflictSide } from './notes-data'
import { titleWithSuffix } from './note-title'
import { isEncrypted } from './note-encryption'
import { readBody } from './notes-storage'

const props = defineProps<{ workspace: NotesWorkspace }>()
const open = defineModel<boolean>('open', { required: true })
const { conflict, status, message } = props.workspace.sync
const choices = ref<Record<string, NotesConflictSide>>({})
const comparison = ref<{ id: string; mine: string; theirs: string }>()
const comparisonError = ref('')
const loading = ref(false)
const confirmation = ref<NotesConflictSide>()
const rows = computed(() => conflict.value?.rows.filter((item) => item.conflict) ?? [])
const canResolve = computed(() => rows.value.every((item) => choices.value[item.id]))
const options = computed(() => [
    { value: '', label: t('notes.chooseVersion') },
    { value: 'local', label: t('notes.useLocal') },
    { value: 'cloud', label: t('notes.useCloud') },
])
let compareRequest = 0
watch(conflict, () => {
    ++compareRequest
    choices.value = {}
    comparison.value = undefined
    comparisonError.value = ''
    loading.value = false
    confirmation.value = undefined
    if (!conflict.value && status.value === 'synced') open.value = false
})
watch(status, (value) => {
    if (value === 'synced' && !conflict.value) open.value = false
})

async function compare(id: string, mine?: NotesEntry, theirs?: NotesEntry) {
    const request = ++compareRequest
    loading.value = true
    comparisonError.value = ''
    comparison.value = undefined
    try {
        const [left, right] = await Promise.all([
            mine?.hash
                ? readBody(mine.hash)
                : Promise.resolve(mine ? t('notes.folder') : t('notes.missingFromVersion')),
            theirs?.hash
                ? props.workspace.sync.readRemoteBody(theirs.hash)
                : Promise.resolve(theirs ? t('notes.folder') : t('notes.missingFromVersion')),
        ])
        const preview = (body: string) => (isEncrypted(body) ? t('notes.encrypted') : body)
        if (request === compareRequest) comparison.value = { id, mine: preview(left), theirs: preview(right) }
    } catch (cause) {
        if (request === compareRequest)
            comparisonError.value = cause instanceof Error ? cause.message : t('notes.readFailed')
    } finally {
        if (request === compareRequest) loading.value = false
    }
}

async function exportLocal() {
    try {
        await props.workspace.exportBackup()
    } catch (cause) {
        comparisonError.value = cause instanceof Error ? cause.message : t('notes.backupFailed')
    }
}

async function copyLocal(item: NotesEntry) {
    if (!item.hash || loading.value) return
    loading.value = true
    comparisonError.value = ''
    try {
        await props.workspace.create(
            'document',
            titleWithSuffix(item.title, t('notes.copySuffix')),
            null,
            await readBody(item.hash),
        )
        await props.workspace.sync.reconsider()
    } catch (cause) {
        comparisonError.value = cause instanceof Error ? cause.message : t('notes.copyFailed')
    } finally {
        loading.value = false
    }
}

function pathLabel(entries: NotesEntry[], entry: NotesEntry | undefined) {
    if (!entry) return t('notes.noItem')
    const parts = [entry.title]
    let next = entry.parentId
    while (next) {
        const folder = entries.find((item) => item.id === next)
        if (!folder) break
        parts.unshift(folder.title)
        next = folder.parentId
    }
    const order = entry.rank === undefined ? '' : t('notes.orderSuffix', { number: entry.rank + 1 })
    return (
        parts.join(' / ') +
        (entry.favorite ? ' ★' : '') +
        order +
        (entry.deletedAt !== null ? t('notes.trashSuffix') : '')
    )
}
</script>

<template>
    <Dialog
        :close-label="t('common.closeDialog')"
        v-model:open="open"
        :title="t('notes.syncConflict')"
        size="lg"
        :dismissible="status !== 'syncing'"
    >
        <div v-if="conflict" class="sync-dialog">
            <p>{{ t(conflict.reason) }}</p>
            <InlineNotice v-if="message || comparisonError" tone="warning" role="alert">{{
                comparisonError || message
            }}</InlineNotice>
            <div v-if="conflict.kind === 'library'" class="versions">
                <section
                    v-for="version in [
                        { key: 'local' as const, name: t('notes.localDirectory'), entries: conflict.local.entries },
                        { key: 'cloud' as const, name: t('notes.cloudDirectory'), entries: conflict.cloud.entries },
                    ]"
                    :key="version.key"
                >
                    <h3>
                        {{
                            t(
                                'notes.versionCount',
                                { version: version.name, count: version.entries.length },
                                version.entries.length,
                            )
                        }}
                    </h3>
                    <ul>
                        <li v-for="item in version.entries" :key="item.id">
                            <span>{{ pathLabel(version.entries, item) }}</span>
                            <Button
                                v-if="item.hash"
                                size="sm"
                                variant="ghost"
                                :disabled="status === 'syncing' || loading"
                                :aria-label="t('notes.viewBodyLabel', { version: version.name, title: item.title })"
                                @click="
                                    compare(
                                        item.id,
                                        conflict.local.entries.find((entry) => entry.id === item.id),
                                        conflict.cloud.entries.find((entry) => entry.id === item.id),
                                    )
                                "
                            >
                                {{ t('notes.viewBody') }}
                            </Button>
                        </li>
                    </ul>
                    <Button size="sm" :disabled="status === 'syncing'" @click="confirmation = version.key">{{
                        t('notes.chooseDirectory', { version: version.name })
                    }}</Button>
                </section>
            </div>
            <ul v-else class="conflict-rows">
                <li v-for="row in rows" :key="row.id">
                    <div class="conflict-row">
                        <div class="row-label">
                            <div>{{ t('notes.localPath', { path: pathLabel(conflict.local.entries, row.mine) }) }}</div>
                            <div>
                                {{ t('notes.cloudPath', { path: pathLabel(conflict.cloud.entries, row.theirs) }) }}
                            </div>
                        </div>
                        <Button
                            v-if="row.mine?.hash || row.theirs?.hash"
                            size="sm"
                            :disabled="status === 'syncing' || loading"
                            @click="compare(row.id, row.mine, row.theirs)"
                            >{{ t('notes.compare') }}</Button
                        >
                        <Button
                            v-if="row.mine?.hash"
                            size="sm"
                            :disabled="status === 'syncing' || loading"
                            @click="copyLocal(row.mine)"
                            >{{ t('notes.copyLocal') }}</Button
                        >
                        <SelectField
                            :model-value="choices[row.id] ?? ''"
                            :label="t('notes.chooseVersionFor', { title: row.mine?.title ?? row.theirs?.title ?? '' })"
                            :options="options"
                            :disabled="status === 'syncing'"
                            @update:model-value="
                                (value) => {
                                    if (value === 'local' || value === 'cloud') choices[row.id] = value
                                    else delete choices[row.id]
                                }
                            "
                        />
                    </div>
                </li>
            </ul>
            <div v-if="comparison" class="versions comparison">
                <section>
                    <h3>{{ t('notes.localBody') }}</h3>
                    <pre>{{ comparison.mine }}</pre>
                </section>
                <section>
                    <h3>{{ t('notes.cloudBody') }}</h3>
                    <pre>{{ comparison.theirs }}</pre>
                </section>
            </div>
            <InlineNotice v-if="confirmation" tone="warning">
                {{ t(confirmation === 'local' ? 'notes.useLocalDirectory' : 'notes.useCloudDirectory') }}
                <template #actions>
                    <Button size="sm" :disabled="status === 'syncing'" @click="confirmation = undefined">{{
                        t('notes.backToCompare')
                    }}</Button>
                    <Button
                        size="sm"
                        variant="primary"
                        :disabled="status === 'syncing'"
                        @click="workspace.sync.resolve(confirmation)"
                        >{{ t('notes.confirmDirectory') }}</Button
                    >
                </template>
            </InlineNotice>
        </div>
        <template #footer>
            <div class="sync-actions">
                <Button size="sm" :disabled="status === 'syncing'" @click="open = false">{{
                    t('notes.resolveLater')
                }}</Button>
                <Button v-if="conflict" size="sm" :disabled="status === 'syncing'" @click="exportLocal">{{
                    t('notes.exportLocal')
                }}</Button>
                <Button
                    v-if="conflict?.kind === 'documents'"
                    size="sm"
                    variant="primary"
                    :disabled="!canResolve || status === 'syncing' || loading"
                    @click="workspace.sync.resolve(choices)"
                    >{{ t('notes.applyVersions') }}</Button
                >
            </div>
        </template>
    </Dialog>
</template>

<style scoped>
.sync-dialog,
.conflict-rows {
    display: grid;
    gap: 12px;
}
.sync-dialog p,
.versions h3 {
    margin: 0;
}
.versions {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
    gap: 12px;
}
.versions section,
.conflict-rows li {
    display: grid;
    align-content: start;
    gap: 8px;
    padding: 10px;
    border: 1px solid var(--zj-border);
    border-radius: 8px;
    min-inline-size: 0;
    overflow-wrap: anywhere;
}
.versions ul {
    margin: 0;
    padding-inline-start: 18px;
    max-block-size: 12rem;
    overflow: auto;
}
.versions section > button {
    justify-self: start;
}
.conflict-rows {
    list-style: none;
    padding: 0;
    margin: 0;
}
.conflict-row,
.sync-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
}
.row-label {
    flex: 1 0 12rem;
    min-width: 0;
}
.comparison pre {
    white-space: pre-wrap;
    margin: 0;
    max-block-size: 15rem;
    overflow: auto;
    font: inherit;
}
.sync-actions {
    justify-content: flex-end;
}
</style>
