<script setup lang="ts">
import { useFantasyUpdates } from '../sync'
import { Accessibility } from '@dnd-kit/dom'
import { DragDropProvider, type DragDropProviderProps, type DragEndEvent, type DragOverEvent } from '@dnd-kit/vue'
import { isSortable } from '@dnd-kit/vue/sortable'
import { computed, nextTick, onMounted, ref, shallowRef } from 'vue'

import type { CharacterProfile, CharacterStore } from '../../../contracts/characters'
import type { EconomyStore } from '../../../contracts/economy'
import { t } from '../../../localization'
import { gridSensors } from '../../../shared/sortable-grid'
import {
    Button,
    ConfirmDialog,
    createMessageQueue,
    Dialog,
    EmptyState,
    InlineNotice,
    MessageHost,
    PageHeading,
} from '../../../ui'
import { PlusIcon } from '../../../ui/icons'
import { lastCharacter, orderedProfiles, profileLabel, rememberCharacter, rememberOrder } from './roster'
import CharacterEditor from './CharacterEditor.vue'
import CharacterHistory from './CharacterHistory.vue'
import CharacterShare from './CharacterShare.vue'
import type { OcrEngine } from '../../../contracts/ocr'
import CharacterProfileCard from './CharacterProfileCard.vue'

const props = defineProps<{
    initialId?: string
    title: string
    store?: CharacterStore
    engine?: OcrEngine
    listStock?: EconomyStore['listStock']
}>()
const profiles = shallowRef<CharacterProfile[]>([])
const roles = computed(() => profiles.value.map((p) => p.draft))
const dialogCharacterId = ref('')
const shareProfile = computed(() => profiles.value.find((p) => p.draft.id === dialogCharacterId.value))
const removalTarget = shallowRef<CharacterProfile>()
const messages = createMessageQueue()
const confirmOpen = ref(false)
const actionError = ref('')
const page = ref<HTMLElement>()
const cardPanes = ref<Record<string, string>>({})
const editor = ref<InstanceType<typeof CharacterEditor>>()
const loading = ref(false)
const loadError = ref('')
const saving = ref(false)
const historyOpen = ref(false)
const shareOpen = ref(false)
const panes = computed(() => [
    { id: 'attrs', label: t('fantasy.roster.attributes') },
    { id: 'school', label: t('fantasy.roster.schoolSkills') },
    { id: 'assist', label: t('fantasy.roster.assist') },
    { id: 'training', label: t('fantasy.roster.training') },
    { id: 'equipment', label: t('fantasy.roster.equipment') },
    { id: 'pets', label: t('fantasy.roster.pets') },
])

async function load() {
    if (!props.store) return
    loading.value = true
    loadError.value = ''
    try {
        profiles.value = orderedProfiles(await props.store.list(), props.store.spaceId)
        const previous = props.initialId || lastCharacter(props.store?.spaceId)
        dialogCharacterId.value = roles.value.find((role) => role.id === previous)?.id ?? roles.value[0]?.id ?? ''
    } catch {
        loadError.value = t('fantasy.link.readError')
    } finally {
        loading.value = false
    }
    await nextTick()
    const card = cardElement(dialogCharacterId.value)
    card?.scrollIntoView({ block: 'start' })
    if (props.initialId && dialogCharacterId.value === props.initialId)
        card?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
}

function cardElement(id: string) {
    return Array.from(page.value?.querySelectorAll<HTMLElement>('.character-card') ?? []).find(
        (element) => element.dataset.characterId === id,
    )
}

const accessibility = Accessibility.configure({
    screenReaderInstructions: {
        get draggable() {
            return t('fantasy.roster.dragInstructions')
        },
    },
    announcements: {
        dragstart: () => t('fantasy.roster.dragStart'),
        dragover: ({ operation: { target } }: DragOverEvent) =>
            isSortable(target) ? t('fantasy.roster.dragPosition', { position: target.index + 1 }) : undefined,
        dragend: ({ canceled }: DragEndEvent) => t(canceled ? 'fantasy.roster.dragCancel' : 'fantasy.roster.dragDrop'),
    },
})
const plugins: DragDropProviderProps['plugins'] = (defaults) => [
    ...defaults.filter((p) => p !== Accessibility),
    accessibility,
]

async function reorder({ operation: { source, target }, canceled }: DragEndEvent) {
    if (!isSortable(source)) return
    const { handle, element } = source
    if (!canceled && isSortable(target) && source.id !== target.id) {
        const next = profiles.value.slice()
        const from = next.findIndex((p) => p.draft.id === source.id)
        const to = next.findIndex((p) => p.draft.id === target.id)
        if (from < 0 || to < 0) return
        const [moved] = next.splice(from, 1)
        next.splice(to, 0, moved)
        profiles.value = next
        if (!rememberOrder(next, props.store?.spaceId)) messages.error(t('fantasy.roster.orderNotSaved'))
        if (props.store?.saveOrder)
            void props.store
                .saveOrder(next.map((p) => p.draft.id))
                .catch(() => messages.error(t('fantasy.roster.orderNotSaved')))
    }
    await nextTick()
    if (
        handle instanceof HTMLElement &&
        handle.isConnected &&
        (document.activeElement === document.body || document.activeElement === element)
    )
        handle.focus({ preventScroll: true })
}

function onSaved(saved: CharacterProfile) {
    const id = saved.draft.id
    const exists = profiles.value.some((p) => p.draft.id === id)
    profiles.value = exists ? profiles.value.map((p) => (p.draft.id === id ? saved : p)) : [saved, ...profiles.value]
    dialogCharacterId.value = id
    rememberCharacter(id, props.store?.spaceId)
    if (!exists) void nextTick(() => cardElement(id)?.scrollIntoView({ block: 'start' }))
    messages.success(t('fantasy.roster.saved'))
}

function openHistory(character: CharacterProfile) {
    dialogCharacterId.value = character.draft.id
    historyOpen.value = true
}

function openShare(character: CharacterProfile) {
    dialogCharacterId.value = character.draft.id
    shareOpen.value = true
}

function requestRemoval(character: CharacterProfile) {
    removalTarget.value = character
    actionError.value = ''
    confirmOpen.value = true
}

function closeRemoval() {
    removalTarget.value = undefined
    focusAfterAction()
}

async function removeCharacter() {
    const target = removalTarget.value
    if (!props.store || !target || saving.value) return
    const { draft, revision } = target
    saving.value = true
    actionError.value = ''
    try {
        await props.store.remove(draft.id, revision)
        profiles.value = profiles.value.filter((p) => p.draft.id !== draft.id)
        delete cardPanes.value[draft.id]
        if (dialogCharacterId.value === draft.id) {
            dialogCharacterId.value = profiles.value[0]?.draft.id ?? ''
        }
        if (lastCharacter(props.store?.spaceId) === draft.id)
            rememberCharacter(dialogCharacterId.value, props.store?.spaceId)
        messages.success(t('fantasy.roster.removed'))
        confirmOpen.value = false
        removalTarget.value = undefined
        await nextTick()
        focusAfterAction()
    } catch (error) {
        actionError.value = t(
            error === 'character-referenced'
                ? 'fantasy.roster.referenced'
                : error === 'revision-conflict'
                  ? 'fantasy.roster.conflict'
                  : 'fantasy.roster.failed',
        )
    } finally {
        saving.value = false
    }
}

function focusAfterAction() {
    if (document.activeElement === document.body) {
        const target =
            page.value?.querySelector<HTMLElement>('.character-grid .character-head button') ??
            page.value?.querySelector<HTMLElement>('.add-character')
        target?.focus({ preventScroll: true })
    }
}

onMounted(load)
useFantasyUpdates(['profile', 'history', 'order'], async () => {
    if (!props.store || saving.value) return
    try {
        profiles.value = orderedProfiles(await props.store.list(), props.store.spaceId)
    } catch {
        loadError.value = t('fantasy.link.readError')
    }
})
</script>

<template>
    <div ref="page" class="character-page">
        <MessageHost :queue="messages" />
        <PageHeading :title="title">
            <template v-if="store" #actions>
                <Button
                    class="add-character"
                    :title="t('fantasy.roster.add')"
                    variant="primary"
                    :disabled="loading || !!loadError"
                    aria-haspopup="dialog"
                    @click="editor?.openEditor()"
                    ><template #icon><PlusIcon class="zj-icon" /></template>{{ t('fantasy.roster.character') }}</Button
                >
            </template>
        </PageHeading>
        <EmptyState v-if="!store" class="empty-page" :title="t('fantasy.roster.desktop')" />
        <template v-else>
            <InlineNotice v-if="loadError" tone="danger" role="alert">
                {{ loadError }}
                <template #actions
                    ><Button size="sm" @click="load">{{ t('common.retry') }}</Button></template
                >
            </InlineNotice>
            <p v-else-if="loading" role="status">{{ t('fantasy.link.loading') }}</p>
            <EmptyState
                v-else-if="!profiles.length"
                class="empty-page"
                role="status"
                :title="t('fantasy.roster.empty')"
            />
            <DragDropProvider v-else :plugins="plugins" :sensors="gridSensors" @drag-end="reorder">
                <div class="character-grid">
                    <CharacterProfileCard
                        v-for="(character, index) in profiles"
                        :key="character.draft.id"
                        :sort-index="index"
                        :can-reorder="profiles.length > 1"
                        :draft="character.draft"
                        :label="profileLabel(character.draft, roles)"
                        :panes="panes"
                        :model-value="cardPanes[character.draft.id] || 'attrs'"
                        @update:model-value="cardPanes[character.draft.id] = $event"
                        @focusin="rememberCharacter(character.draft.id, props.store?.spaceId)"
                        @edit="editor?.openEditor(character, cardPanes[character.draft.id])"
                        @history="openHistory(character)"
                        @share="openShare(character)"
                        @remove="requestRemoval(character)"
                        @edit-asset="(group, index) => editor?.editItem(character, group, index)"
                        @add-asset="(group, slot) => editor?.startAsset(character, group, slot)"
                        @edit-metric="editor?.editMetric(character, $event)"
                    />
                </div>
            </DragDropProvider>
            <ConfirmDialog
                v-if="removalTarget"
                v-model:open="confirmOpen"
                :busy="saving"
                :error="actionError"
                :cancel-label="t('common.cancel')"
                :title="t('fantasy.roster.removeTitle', { name: profileLabel(removalTarget.draft, roles) })"
                :description="t('fantasy.roster.removeHint')"
                :confirm-label="t('common.confirmDelete')"
                @confirm="removeCharacter"
                @closed="closeRemoval"
            />

            <CharacterEditor
                ref="editor"
                :store="store"
                :engine="engine"
                :panes="panes"
                :list-stock="listStock"
                @saved="onSaved"
            />

            <CharacterShare v-if="shareProfile" v-model:open="shareOpen" :draft="shareProfile.draft" />
            <Dialog
                class="history-dialog"
                v-model:open="historyOpen"
                :title="t('fantasy.roster.history')"
                :close-label="t('common.closeDialog')"
                size="lg"
            >
                <CharacterHistory v-if="historyOpen" :initial="dialogCharacterId" :roles="roles" :store="store" />
            </Dialog>
        </template>
    </div>
</template>

<style scoped>
.character-page {
    flex: 1;
    min-block-size: 0;
    display: flex;
    flex-direction: column;
    gap: var(--zj-page-gap);
    container: character-page / inline-size;
}
.empty-page {
    align-self: center;
    margin-block: auto;
}
.character-grid {
    --character-card-width: 376px;
    flex: 1;
    min-block-size: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, min(100%, var(--character-card-width)));
    align-content: start;
    gap: 14px;
    overflow: auto;
    overscroll-behavior: contain;
    scrollbar-width: none;
    padding: 2px 4px 8px;
}
.character-grid::-webkit-scrollbar {
    display: none;
    width: 0;
    height: 0;
}
@container character-page (max-width: 550px) {
    .character-page :deep(.heading-copy) {
        flex-basis: 8rem;
    }
}
.history-dialog.is-lg {
    --_dialog-width: 65rem;
}
</style>
