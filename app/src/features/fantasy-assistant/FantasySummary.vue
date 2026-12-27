<script setup lang="ts">
import { SurfacePanel } from '../../ui'

defineProps<{ title?: string }>()
</script>

<template>
    <SurfacePanel variant="raised" class="panorama fantasy-panel">
        <header v-if="title" class="summary-head">
            <h2>{{ title }}</h2>
            <slot name="actions" />
        </header>
        <slot />
    </SurfacePanel>
</template>

<style scoped>
.panorama {
    --zj-panel-padding: 12px 20px;
    --summary-tint: color-mix(in srgb, var(--zj-button-primary-surface) 76%, var(--zj-surface));
    min-block-size: 132px;
    display: grid;
    align-content: center;
    gap: 8px;
    isolation: isolate;
    overflow: clip;
}
/* 保留不同景物的明暗，用主题强调色重新着色，文字区只保留淡淡的底纹。 */
.panorama::before,
.panorama::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    pointer-events: none;
    background: var(--summary-tint) var(--summary-art) right center / var(--summary-size, auto 100%) no-repeat;
    background-blend-mode: luminosity;
    mask-image: linear-gradient(to right, transparent 42%, #0002 67%, #000d 90%);
}
.panorama::after {
    background-size: cover;
    background-position: center;
    mask-image: linear-gradient(to right, #0002, #0001 42%, transparent 72%);
}
.summary-head {
    min-height: 30px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
}
h2 {
    margin: 0;
    font-size: var(--zj-text-subtitle);
    font-weight: 400;
}
.panorama :slotted(.summary-stats) {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0;
    min-width: 0;
    max-inline-size: min(100%, var(--summary-width, clamp(580px, 65cqi, 850px)));
}
.panorama :deep(.stat) {
    position: relative;
    min-width: 0;
    height: auto;
    white-space: normal;
    overflow-wrap: anywhere;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 3px 8px;
    align-items: center;
    text-align: start;
    padding: 4px 0 4px clamp(10px, 1.6cqi, 24px);
    font-size: var(--zj-text-control);
    color: var(--zj-ink);
}
.panorama :deep(.stat:first-child) {
    padding-inline-start: 0;
}
.panorama :deep(.stat + .stat::before) {
    content: '';
    position: absolute;
    inset: 12% auto 12% 0;
    border-inline-start: 1px solid var(--zj-border);
}
.panorama :deep(.stat img) {
    grid-row: span 2;
    inline-size: clamp(30px, 3cqi, 39px);
    aspect-ratio: 1;
    block-size: auto;
    object-fit: contain;
    align-self: center;
}
.panorama :deep(.stat .amount) {
    font-size: clamp(17px, 1.85cqi, 23px);
    font-variant-numeric: tabular-nums;
}
.panorama :deep(.stat:has(small) img) {
    grid-row: span 3;
}
.panorama :deep(.stat small) {
    font-size: var(--zj-text-caption);
    color: var(--zj-muted);
}
@media (max-height: 810px) {
    .panorama {
        min-block-size: 104px;
        --zj-panel-padding: 7px 16px;
        gap: 4px;
    }
    .panorama :deep(.stat) {
        padding-block: 1px;
        row-gap: 1px;
    }
}
@container (max-width: 730px) {
    .panorama {
        min-block-size: 188px;
    }
    .panorama::before {
        opacity: 0.34;
    }
    .panorama :slotted(.summary-stats) {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        row-gap: 6px;
    }
    .panorama :deep(.stat:nth-child(odd)) {
        padding-inline-start: 0;
    }
    .panorama :deep(.stat:nth-child(odd)::before) {
        display: none;
    }
}
@media (max-height: 810px) {
    @container (max-width: 730px) {
        .panorama {
            min-block-size: 156px;
        }
    }
}
@media (max-height: 695px) {
    @container (min-width: 731px) {
        .panorama {
            min-block-size: 68px;
            --zj-panel-padding: 3px 14px;
            align-items: center;
            gap: 14px;
        }
        .panorama:has(.summary-head) {
            grid-template-columns: max-content minmax(0, 1fr);
        }
        .summary-head {
            display: grid;
            gap: 0;
        }
        .summary-head :slotted(button) {
            justify-self: start;
        }
        .panorama :deep(.stat) {
            padding-block: 0;
        }
        .panorama::before {
            mask-image: linear-gradient(to right, transparent 52%, #0002 80%, #0009);
        }
    }
}
@media (forced-colors: active) {
    .panorama::before,
    .panorama::after {
        display: none;
    }
}
</style>
