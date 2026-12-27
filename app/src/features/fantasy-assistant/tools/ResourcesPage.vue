<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { t } from '../../../localization'
import { paginationLabels } from '../../../localization/pagination'
import { Button, Dialog, EmptyState, PageHeading, Pagination, SelectField, SurfacePanel } from '../../../ui'
import { SearchIcon } from '../../../ui/icons'
import FantasyFilters from '../FantasyFilters.vue'
import ResourceCard from './ResourceCard.vue'
import ResourceImage from './ResourceImage.vue'
import {
    categoryNames,
    matchesResource,
    normalizeResourceSearch,
    resourceCatalog,
    type GameResource,
    type ResourceCategory,
} from './resource-catalog'

defineProps<{ title: string }>()

const category = ref('gear')
const group = ref('')
const level = ref('')
const toolbar = ref<InstanceType<typeof FantasyFilters>>()
const search = ref('')
const picked = ref<GameResource>()
const open = ref(false)
const pageSize = 40
const page = ref(1)
const categoryLabel = (value: ResourceCategory) => t(`fantasy.resources.category.${value}`)
const categories = computed(() => [
    { value: '', label: t('fantasy.resources.allCategories') },
    ...Object.keys(categoryNames).map((value) => ({ value, label: categoryLabel(value as ResourceCategory) })),
])
const categoryItems = computed(() =>
    resourceCatalog.filter((item) => !category.value || category.value === item.category),
)
const groups = computed(() => [
    { value: '', label: t('fantasy.resources.allGroups') },
    ...[...new Set(categoryItems.value.map((item) => item.group).filter(Boolean))].map((value) => ({
        value,
        label: value,
    })),
])
const levels = computed(() => {
    const values = categoryItems.value
        .filter((item) => !group.value || item.group === group.value)
        .flatMap((item) => (item.level === undefined ? [] : [item.level, item.levelMax ?? item.level]))
    return [
        { value: '', label: t('fantasy.resources.allLevels') },
        ...[...new Set(values)]
            .sort((a, b) => a - b)
            .map((value) => ({
                value: String(value),
                label: t('fantasy.resources.levelValue', { value }),
            })),
    ]
})
const match = computed(() => {
    const key = normalizeResourceSearch(search.value)
    return categoryItems.value.filter((item) => matchesResource(item, key, group.value, level.value))
})
const pageCount = computed(() => Math.ceil(match.value.length / pageSize))
const sections = computed(() => {
    const result = new Map<ResourceCategory, GameResource[]>()
    const start = (page.value - 1) * pageSize
    for (const item of match.value.slice(start, start + pageSize)) {
        const section = result.get(item.category) ?? []
        section.push(item)
        result.set(item.category, section)
    }
    return result
})

watch([search, category, group, level], () => {
    page.value = 1
})

function details(item: GameResource) {
    const { level, levelMax } = item
    const levelText =
        level === undefined
            ? ''
            : levelMax !== undefined && levelMax > level
              ? t('fantasy.resources.levelRange', { start: level, end: levelMax })
              : t('fantasy.resources.levelValue', { value: level })
    return [item.group, levelText].filter(Boolean).join(' · ')
}

function chooseCategory() {
    group.value = ''
    level.value = ''
}

function clearSearch() {
    search.value = ''
    chooseCategory()
    toolbar.value?.focus()
}

function chooseGroup() {
    if (!levels.value.some((option) => option.value === level.value)) level.value = ''
}

function preview(item: GameResource) {
    picked.value = item
    open.value = true
}
</script>

<template>
    <div class="mh-tool">
        <PageHeading :title="title" />
        <FantasyFilters
            ref="toolbar"
            class="resource-filters"
            v-model="search"
            :label="t('fantasy.resources.search')"
            :maxlength="80"
        >
            <SelectField
                v-model="category"
                :label="t('fantasy.resources.categoryLabel')"
                :options="categories"
                @update:model-value="chooseCategory"
            />
            <SelectField
                v-if="groups.length > 1"
                v-model="group"
                :label="t('fantasy.resources.group')"
                :options="groups"
                @update:model-value="chooseGroup"
            />
            <SelectField
                v-if="levels.length > 1"
                v-model="level"
                :label="t('fantasy.resources.level')"
                :options="levels"
            />
        </FantasyFilters>
        <section
            v-for="[kind, items] in sections"
            :key="kind"
            :aria-label="categoryLabel(kind)"
            class="resource-section"
        >
            <h2>{{ categoryLabel(kind) }}</h2>
            <ul class="resource-cards mh-tool-list">
                <li v-for="item in items" :key="item.id">
                    <ResourceCard :name="item.name" :image="item.image" :detail="details(item)" @open="preview(item)" />
                </li>
            </ul>
        </section>
        <SurfacePanel v-if="!match.length" class="fantasy-panel" role="status">
            <EmptyState class="fantasy-empty" :title="t('fantasy.resources.empty')" :icon="SearchIcon">
                <template #actions
                    ><Button size="sm" @click="clearSearch">{{ t('fantasy.filters.clear') }}</Button></template
                >
            </EmptyState>
        </SurfacePanel>
        <div class="resource-footer">
            <p class="resource-count" role="status">{{ t('fantasy.resources.count', { count: match.length }) }}</p>
            <Pagination
                v-if="pageCount > 1"
                v-model="page"
                size="sm"
                :label="t('fantasy.resources.pagination')"
                :page-count="pageCount"
                v-bind="paginationLabels"
            />
        </div>
        <Dialog
            v-model:open="open"
            size="sm"
            :title="picked?.name || t('fantasy.resources.preview')"
            :description="picked ? categoryLabel(picked.category) : undefined"
            :close-label="t('fantasy.resources.closePreview')"
        >
            <div v-if="picked" class="resource-preview">
                <ResourceImage :src="picked.image" :name="picked.name" preview />
                <p v-if="details(picked)">{{ details(picked) }}</p>
                <p v-if="picked.aliases?.length">
                    {{ t('fantasy.resources.aliases', { names: picked.aliases.join('、') }) }}
                </p>
            </div>
        </Dialog>
    </div>
</template>
<style src="./tools.css" scoped></style>

<style scoped>
.resource-filters {
    --filter-search-width: 16rem;
    --filter-select-width: 9rem;
}
.resource-count {
    margin: 0;
    font-size: var(--zj-text-caption, 12px);
    color: var(--zj-muted);
}
.resource-footer {
    --zj-pagination-align: end;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 12px;
}
.resource-section {
    display: grid;
    gap: 8px;
    padding-block: 4px;
}
.resource-section h2 {
    margin: 0;
    font-size: var(--zj-text-section, 15px);
    font-weight: 400;
}
.resource-cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 132px), 1fr));
    grid-auto-rows: 1fr;
    gap: 10px;
}
.resource-preview {
    display: grid;
    gap: 8px;
}
.resource-preview p {
    margin: 0;
    color: var(--zj-muted);
    overflow-wrap: anywhere;
}
</style>
