<script setup lang="ts">
import { useId } from 'vue'
import ActionRow from './ActionRow.vue'
import SurfacePanel from './SurfacePanel.vue'
import type { ShortcutItem } from './types'

defineProps<{ items: readonly ShortcutItem[] }>()
const emit = defineEmits<{ select: [id: string] }>()
const cardId = useId()
</script>

<template>
    <SurfacePanel class="shortcut-card" corners="all">
        <ul class="shortcut-list" role="list">
            <li v-for="(item, index) in items" :key="item.id">
                <ActionRow
                    :label="item.label"
                    :aria-describedby="item.description ? `${cardId}-${index}` : undefined"
                    @click="emit('select', item.id)"
                >
                    <template v-if="item.icon" #icon>
                        <component :is="item.icon" class="zj-icon" aria-hidden="true" />
                    </template>
                </ActionRow>
                <p v-if="item.description" :id="`${cardId}-${index}`">{{ item.description }}</p>
            </li>
        </ul>
    </SurfacePanel>
</template>

<style scoped>
.shortcut-card {
    --zj-panel-padding: 18px;
}
.shortcut-list {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr));
    gap: 16px 20px;
    margin: 0;
    padding: 0;
    list-style: none;
    overflow-wrap: anywhere;
}
.shortcut-list p {
    margin: 6px 3px 0;
    color: var(--zj-muted, #626463);
    font-size: var(--zj-text-caption, 12px);
}
</style>
