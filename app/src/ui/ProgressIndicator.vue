<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
    defineProps<{
        label: string
        percent: number | null
        shape?: 'ticks' | 'ring'
        valueText?: string
        caption?: string
        missingLabel?: string
    }>(),
    { shape: 'ticks', missingLabel: '暂无数据' },
)
const value = computed(() =>
    props.percent === null || !Number.isFinite(props.percent) ? null : Math.max(0, Math.min(100, props.percent)),
)
</script>

<template>
    <div
        class="progress-indicator"
        :class="shape"
        role="progressbar"
        :aria-label="label"
        aria-valuemin="0"
        aria-valuemax="100"
        :aria-valuenow="value ?? undefined"
        :aria-valuetext="valueText ?? (value === null ? missingLabel : undefined)"
    >
        <template v-if="shape === 'ring'">
            <svg viewBox="0 0 72 72" aria-hidden="true">
                <circle class="ring-track" cx="36" cy="36" r="30" />
                <circle
                    v-if="value"
                    class="ring-fill"
                    cx="36"
                    cy="36"
                    r="30"
                    pathLength="100"
                    :stroke-dasharray="`${value} 100`"
                />
            </svg>
            <span class="readout" aria-hidden="true"
                >{{ value === null ? missingLabel : `${Math.round(value)}%`
                }}<small v-if="caption">{{ caption }}</small></span
            >
        </template>
        <span v-else-if="value === null" class="missing" aria-hidden="true">{{ missingLabel }}</span>
        <template v-else>
            <span v-for="n in 10" :key="n" class="tick" aria-hidden="true"
                ><i :style="{ width: `${Math.max(0, Math.min(100, value * 10 - (n - 1) * 100))}%` }"
            /></span>
        </template>
    </div>
</template>

<style scoped>
.progress-indicator {
    --fill: var(--zj-progress-fill, var(--zj-control-on, #485550));
    --track: var(--zj-border, #24262522);
    min-inline-size: 0;
}
.ring {
    position: relative;
    display: grid;
    place-items: center;
    inline-size: 68px;
}
.ring svg {
    display: block;
    width: 100%;
    fill: none;
    stroke: var(--track);
    stroke-width: 5;
}
.ring-track {
    filter: drop-shadow(0 1px 0 #ffffff42);
}
.ring-fill {
    stroke: var(--fill);
    filter: drop-shadow(0 -0.5px 0 #ffffff46) drop-shadow(0 1px 0.6px #24262558);
    stroke-linecap: round;
    transform: rotate(-90deg);
    transform-origin: center;
}
.readout {
    position: absolute;
    display: grid;
    text-align: center;
    font-size: var(--zj-text-section, 15px);
    font-variant-numeric: tabular-nums;
}
.readout small {
    font-size: 9px;
    color: var(--zj-ui-muted, #505755);
}
.ticks {
    display: grid;
    grid-template-columns: repeat(10, minmax(0, 1fr));
    gap: 2px;
}
.missing {
    grid-column: 1 / -1;
    color: var(--zj-ui-muted, #425047);
    font-size: var(--zj-text-caption, 12px);
    overflow-wrap: anywhere;
}
.tick {
    block-size: 7px;
    overflow: clip;
    border-radius: 2px;
    background: var(--track);
    box-shadow:
        inset 0 1px 1px #24262544,
        0 1px #ffffff36;
}
.tick i {
    display: block;
    height: 100%;
    border-radius: inherit;
    background: linear-gradient(var(--fill), color-mix(in srgb, var(--fill) 86%, black));
    box-shadow:
        inset 0 1px #ffffff42,
        inset 0 -1px #161b1850;
}
@media (forced-colors: active) {
    .progress-indicator {
        --fill: Highlight;
        --track: GrayText;
        forced-color-adjust: none;
    }
    .tick,
    .tick i {
        box-shadow: none;
    }
    .tick i {
        background: Highlight;
    }
    .ring svg > circle {
        filter: none;
    }
}
</style>
