<script setup lang="ts">
import { t } from '../../localization'
import { ArrowUpIcon, ListIcon } from '../../ui/icons'
import { computed, nextTick, useId, useTemplateRef, watch } from 'vue'

import { PageHeading } from '../../ui'
import { componentCatalog, componentGroups } from './catalog'
import type { ComponentLocation } from './catalog'
import ComponentExample from './ComponentExample.vue'

const props = defineProps<{ categoryId: string; navigationRequest?: ComponentLocation }>()
const emit = defineEmits<{ positioned: [request: ComponentLocation] }>()
const group = computed(() => componentGroups.find((item) => item.id === props.categoryId))
const examples = computed(() => componentCatalog.filter((item) => item.categoryId === props.categoryId))
const id = useId()
const indexId = `${id}-index`
const categoryStart = useTemplateRef<HTMLElement>('categoryStart')

function anchorId(exampleId: string) {
    return `${id}-${exampleId}`
}

function reveal(id: string, animate = false) {
    const target = document.getElementById(id)
    if (!target) return
    const smooth = animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    target.focus({ preventScroll: true })
    target.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'instant' })
}

watch(
    [categoryStart, () => props.categoryId, () => props.navigationRequest],
    async ([start, category, request], [previousStart, previousCategory]) => {
        if (!start || (!request && start === previousStart && category === previousCategory)) return
        // 先让工作台处理分区切换时的滚动复位，再定位到示例。
        await nextTick()
        if (categoryStart.value !== start || props.categoryId !== category || props.navigationRequest !== request)
            return
        if (request?.categoryId === category && request.exampleId) reveal(anchorId(request.exampleId))
        else start.scrollIntoView({ block: 'nearest', behavior: 'instant' })
        if (request) emit('positioned', request)
    },
    { flush: 'post' },
)
</script>

<template>
    <div v-if="group" class="component-gallery">
        <div ref="categoryStart" class="category-start">
            <PageHeading :title="group.label" :description="group.description">
                <template #actions
                    ><span class="directory-count">{{
                        t('components.count', { count: examples.length }, examples.length)
                    }}</span></template
                >
            </PageHeading>
            <nav
                v-if="examples.length > 1"
                :id="indexId"
                class="jump-index"
                :aria-label="t('components.jump')"
                tabindex="-1"
            >
                <span class="jump-label"
                    ><ListIcon class="zj-icon" aria-hidden="true" />{{ t('components.jumpShort') }}</span
                >
                <ul class="jump-links">
                    <li v-for="item in examples" :key="item.id">
                        <a
                            class="jump-link"
                            :href="`#${anchorId(item.id)}`"
                            @click.prevent="reveal(anchorId(item.id), true)"
                            >{{ item.label }}</a
                        >
                    </li>
                </ul>
            </nav>
        </div>
        <ComponentExample
            v-for="item in examples"
            :key="item.id"
            class="directory-example"
            :entry="item"
            :anchor-id="anchorId(item.id)"
        >
            <template v-if="examples.length > 1" #actions>
                <a class="index-return" :href="`#${indexId}`" @click.prevent="reveal(indexId, true)">
                    <ArrowUpIcon class="zj-icon" aria-hidden="true" />{{ t('components.backToIndex') }}
                </a>
            </template>
        </ComponentExample>
    </div>
</template>

<style scoped>
.component-gallery {
    display: grid;
    gap: 24px;
    min-inline-size: 0;
    max-inline-size: 1080px;
    margin-inline: auto;
}
.component-gallery:has(> .category-start > :only-child) {
    gap: var(--zj-page-gap);
}
.category-start {
    display: grid;
    gap: var(--zj-page-gap);
    min-inline-size: 0;
    container-type: inline-size;
}
.directory-count {
    color: var(--zj-ui-muted);
    white-space: nowrap;
    font-size: var(--zj-text-caption, 12px);
    font-variant-numeric: tabular-nums;
}
.jump-index {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 8px 12px;
    scroll-margin-block-start: 12px;
}
.jump-index:focus-visible {
    outline: 2px solid var(--zj-focus);
    outline-offset: 4px;
    border-radius: 4px;
}
.jump-label {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    color: var(--zj-ui-muted);
    white-space: nowrap;
    font-size: var(--zj-text-caption, 12px);
}
.jump-label .zj-icon,
.index-return .zj-icon {
    inline-size: 13px;
    block-size: 13px;
}
.jump-links {
    display: flex;
    flex: 1 1 14rem;
    flex-wrap: wrap;
    gap: 6px;
    margin: 0;
    padding: 0;
    min-inline-size: 0;
    list-style: none;
}
.jump-link,
.index-return {
    display: inline-flex;
    align-items: center;
    min-block-size: 28px;
    border-radius: var(--zj-control-radius-inner);
    font-size: var(--zj-text-caption, 12px);
    text-decoration: none;
    transition: background-color var(--zj-motion-fast) var(--zj-motion-ease);
}
.jump-link {
    padding-inline: 9px;
    border: 1px solid var(--zj-border);
    background-color: var(--zj-button-secondary-surface);
    color: var(--zj-ink);
}
.index-return {
    gap: 4px;
    padding-inline: 6px;
    color: var(--zj-ui-muted);
    user-select: none;
}
.jump-link:hover,
.index-return:hover {
    background-color: color-mix(in srgb, var(--zj-status-neutral-surface) 68%, transparent);
}
.directory-example + .directory-example {
    padding-block-start: 24px;
    border-block-start: 1px solid var(--zj-border);
    box-shadow: inset var(--zj-rule);
}
@container (max-width: 480px) {
    .jump-index {
        display: grid;
        gap: 6px;
    }
}
@media (prefers-reduced-motion: reduce) {
    .jump-link,
    .index-return {
        transition: none;
    }
}
</style>
