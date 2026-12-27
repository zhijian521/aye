<script setup lang="ts">
import { computed, useTemplateRef, watch } from 'vue'

import type { CharacterDraft } from '../../../contracts/characters'
import { t } from '../../../localization'
import { useSortableGridItem } from '../../../shared/sortable-grid'
import { Button, SurfacePanel, Tabs, type TabItem } from '../../../ui'
import { PlusIcon } from '../../../ui/icons'
import type { AssetGroup } from './assets'
import { equippedGear } from './game-icons'
import CharacterEquipmentBoard from './CharacterEquipmentBoard.vue'
import CharacterHeader from './CharacterHeader.vue'
import CharacterMetrics from './CharacterMetrics.vue'
import CharacterPetCard from './CharacterPetCard.vue'
import type { MetricKey } from './metrics'

const props = defineProps<{
    draft: CharacterDraft
    label: string
    panes: readonly TabItem[]
    sortIndex: number
    canReorder: boolean
}>()
const pane = defineModel<string>({ required: true })
const emit = defineEmits<{
    edit: []
    history: []
    share: []
    remove: []
    editAsset: [group: AssetGroup, index: number]
    addAsset: [group: AssetGroup, slot?: string]
    editMetric: [field: MetricKey]
}>()
const tabs = useTemplateRef<InstanceType<typeof Tabs>>('tabs')
const card = useTemplateRef<InstanceType<typeof SurfacePanel>>('card')
const { isDragging, isDropTarget } = useSortableGridItem({
    id: () => props.draft.id,
    index: () => props.sortIndex,
    type: 'character',
    accept: 'character',
    element: card,
    handle: () => card.value?.$el.querySelector('.character-identity'),
    disabled: () => !props.canReorder,
})
const equipment = computed(() => equippedGear(props.draft.equipment))
watch(
    pane,
    () => {
        const root = tabs.value?.$el as HTMLElement | undefined
        root?.querySelector<HTMLElement>('[role="tabpanel"]')?.scrollTo(0, 0)
    },
    { flush: 'post' },
)
</script>

<template>
    <SurfacePanel
        ref="card"
        as="section"
        variant="raised"
        class="character-card"
        :data-character-id="draft.id"
        :class="{ 'is-dragging': isDragging, 'is-drop-target': isDropTarget }"
        :aria-label="t('fantasy.roster.region', { name: label })"
    >
        <CharacterHeader
            :draft="draft"
            :drag-label="canReorder ? t('fantasy.roster.drag', { name: label }) : undefined"
            @edit="emit('edit')"
            @history="emit('history')"
            @share="emit('share')"
            @remove="emit('remove')"
        />
        <Tabs
            ref="tabs"
            v-model="pane"
            class="profile-tabs"
            variant="compact"
            :items="panes"
            :label="t('fantasy.roster.sections', { name: label })"
            v-slot="{ active }"
        >
            <div class="character-pane">
                <CharacterEquipmentBoard
                    v-if="active.id === 'equipment'"
                    :equipment="equipment"
                    @inspect="emit('editAsset', 'equipment', equipment.indexOf($event))"
                    @add="emit('addAsset', 'equipment', $event)"
                />
                <template v-else-if="active.id === 'pets'">
                    <Button
                        size="sm"
                        class="add-pet"
                        :disabled="draft.pets.length >= 30"
                        aria-haspopup="dialog"
                        @click="emit('addAsset', 'pets')"
                    >
                        <template #icon><PlusIcon class="zj-icon" /></template>{{ t('fantasy.assets.addPet') }}
                    </Button>
                    <p v-if="!draft.pets.length">{{ t('fantasy.roster.noRecords', { section: active.label }) }}</p>
                    <ul v-else class="character-assets">
                        <li v-for="(pet, index) in draft.pets" :key="index">
                            <CharacterPetCard :pet="pet" @inspect="emit('editAsset', 'pets', index)" />
                        </li>
                    </ul>
                </template>
                <CharacterMetrics
                    v-else
                    :pane="active.id"
                    :school="draft.school"
                    :metrics="draft.metrics"
                    @edit="emit('editMetric', $event)"
                />
            </div>
        </Tabs>
    </SurfacePanel>
</template>

<style scoped>
.character-card.is-drop-target {
    --zj-panel-shadow: var(--zj-drop-shadow);
}
.character-card.is-dragging {
    z-index: 1;
    --zj-panel-shadow: var(--zj-drag-shadow);
}
.character-card {
    --zj-panel-padding: 0px;
    --zj-panel-radius: var(--zj-radius);
    min-inline-size: 0;
    block-size: 640px;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    overflow: hidden;
}
.profile-tabs {
    --zj-tabs-track-inset: var(--zj-space-md);
    min-block-size: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
    overflow: hidden;
}
.profile-tabs :deep([role='tabpanel']) {
    min-block-size: 0;
    overflow: auto;
    padding: var(--zj-space-md) var(--zj-space-md) var(--zj-space-lg);
}
.character-pane {
    min-block-size: 100%;
}
.character-pane :deep(:is(.pet-slip, .pet-board, .gear-slot)) {
    background: var(--zj-panel-quiet-background);
    box-shadow: var(--zj-rule);
    transition:
        background-color var(--zj-motion-fast),
        box-shadow var(--zj-motion-fast);
}
.character-pane :deep(.pet-value) {
    min-inline-size: 3.6em;
    padding: 1px 6px;
    border-radius: var(--zj-radius);
    text-align: center;
    background: var(--zj-button-secondary-surface);
    box-shadow: var(--zj-button-secondary-shadow);
}
.character-pane :deep(:is(.gear-slot, .pet-board):is(:hover, :focus-visible)) {
    background: var(--zj-menu-hover);
    box-shadow: var(--zj-button-secondary-shadow);
}
.character-pane :deep(:is(.gear-slot, .pet-board):active) {
    box-shadow: var(--zj-inset-shadow);
}
.character-pane :deep(.character-value) {
    color: var(--zj-focus);
    font-size: calc(1em + 2px);
}
.character-assets {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 305px), 1fr));
    gap: 10px;
    margin: 0;
    padding: 0;
    list-style: none;
}
.character-assets > li {
    min-inline-size: 0;
}
.add-pet {
    margin-block-end: 10px;
}
@media (prefers-reduced-motion: reduce) {
    .character-pane :deep(:is(.pet-slip, .pet-board, .gear-slot)) {
        transition: none;
    }
}
</style>
