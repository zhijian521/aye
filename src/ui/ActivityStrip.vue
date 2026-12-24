<script setup lang="ts">
import type { ActivityMark } from './types'

const props = defineProps<{ label: string; items: readonly ActivityMark[] }>()
</script>

<template>
    <span
        v-if="items.length"
        class="activity-strip"
        role="img"
        :aria-label="`${props.label}：${items.map((item) => item.label).join('、')}`"
    >
        <i
            v-for="item in items"
            :key="item.id"
            class="activity-mark"
            :class="`is-${item.state}`"
            aria-hidden="true"
        ></i>
    </span>
</template>

<style scoped>
.activity-strip {
    display: inline-flex;
    align-items: end;
    flex-wrap: wrap;
    gap: 3px 2px;
    max-inline-size: 100%;
}
.activity-mark {
    display: block;
    inline-size: 4px;
    block-size: 12px;
    border: 1px solid var(--zj-activity-ink, #446152);
    border-radius: 2px;
    background: var(--zj-activity-ink, #446152);
}
.activity-mark.is-issue {
    block-size: 7px;
    border-color: var(--zj-activity-issue, #8f4838);
    background: var(--zj-activity-issue, #8f4838);
}
.activity-mark.is-missing {
    border-style: dashed;
    background: transparent;
}
@media (forced-colors: active) {
    .activity-mark {
        forced-color-adjust: none;
        border-color: CanvasText;
        background: CanvasText;
    }
    .activity-mark.is-missing {
        background: Canvas;
    }
}
</style>
