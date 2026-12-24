<script setup lang="ts">
import { computed, ref } from 'vue'

import { t } from '../../localization'
import { SearchField, SidebarNav } from '../../ui'
import { componentNavigation, searchComponents } from './catalog'

const props = defineProps<{ categoryId: string }>()
const emit = defineEmits<{ selectCategory: [id: string]; selectExample: [id: string] }>()
const query = ref('')
const searching = computed(() => Boolean(query.value.trim()))
const results = computed(() => (searching.value ? searchComponents(query.value) : []))
const groups = computed(() => (searching.value ? results.value : componentNavigation.value))
const activeId = computed(() => (searching.value ? '' : props.categoryId))

function select(id: string) {
    if (searching.value) emit('selectExample', id)
    else emit('selectCategory', id)
}
</script>

<template>
    <section class="component-index" :aria-label="t('nav.componentDirectory')">
        <SearchField v-model="query" :label="t('nav.componentSearch')" :placeholder="t('nav.componentSearch')" />
        <SidebarNav
            v-if="groups.length"
            :key="searching ? 'results' : 'categories'"
            :model-value="activeId"
            class="component-index-list"
            :label="t('nav.componentCategories')"
            :groups="groups"
            @select="select"
        />
        <p v-else class="no-components" role="status">{{ t('nav.componentEmpty') }}</p>
    </section>
</template>

<style scoped>
.component-index {
    gap: 12px;
}
:global(.workbench:not(.is-desktop) .component-index-list) {
    max-block-size: min(650px, calc(100dvh - 190px));
    padding: 3px;
    margin: -3px;
    overflow: auto;
}
@media (max-width: 760px) {
    :global(.workbench:not(.is-desktop) .component-index-list) {
        max-block-size: min(160px, 27dvh);
    }
}
.no-components {
    margin: 0;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption, 12px);
}
</style>
