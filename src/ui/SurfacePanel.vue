<script setup lang="ts">
withDefaults(
    defineProps<{
        as?: 'div' | 'section' | 'article' | 'li'
        variant?: 'raised' | 'glass' | 'quiet'
        corners?: boolean | 'all'
    }>(),
    { as: 'div', variant: 'raised' },
)
</script>

<template>
    <component :is="as" class="surface-panel" :class="`is-${variant}`">
        <slot />
        <template v-if="corners">
            <svg
                v-for="corner in corners === 'all'
                    ? ['top-left', 'bottom-left', 'top-right', 'bottom-right']
                    : ['top-left', 'bottom-left']"
                :key="corner"
                class="panel-corner"
                :class="`corner-${corner}`"
                viewBox="0 0 10 10"
                aria-hidden="true"
            >
                <path class="corner-light" d="M1.3 8.7V4.8Q1.3 1.3 4.8 1.3h3.9M3.6 8.7V6.2q0-2.6 2.6-2.6h2.5" />
                <path class="corner-cut" d="M.7 8.1V4.3Q.7.7 4.3.7h3.8M3 8.1V5.6Q3 3 5.6 3h2.5" />
            </svg>
        </template>
    </component>
</template>

<style scoped>
.surface-panel {
    position: var(--zj-panel-position, relative);
    min-width: 0;
    padding: var(--zj-panel-padding, var(--zj-space-lg, 16px));
    border: 1px solid transparent;
    border-radius: var(--zj-panel-radius, var(--zj-radius, 10px));
}
.surface-panel.is-raised {
    border-color: var(--zj-panel-edge, #edf3ef0f #edf3ef08 #edf3ef13 #edf3ef0a);
    background: var(--zj-panel-background, var(--zj-surface, #a8a8a8));
    box-shadow: var(
        --zj-panel-shadow,
        var(
            --zj-panel-raised-shadow,
            inset 0 1px 1px #eaf2ec0d,
            inset 0 -1px 1px #f4f7f40f,
            -5px 3px 11px #282c281b,
            0 13px 20px -6px #282c281d
        )
    );
}
.surface-panel.is-glass {
    border-color: #ffffff57;
    background: var(--zj-panel-background, var(--zj-panel-glass, linear-gradient(150deg, #ffffff2e, #bcbfbd35)));
    box-shadow: var(--zj-glass-shadow, inset 0 1px 1px #ffffff40, 0 8px 17px #27272717);
}
.surface-panel.is-quiet {
    border-color: var(--zj-border);
    background: var(--zj-panel-quiet-background, #ffffff19);
    box-shadow: none;
}
.panel-corner {
    position: absolute;
    width: 9px;
    height: 9px;
    pointer-events: none;
    fill: none;
    stroke-width: 0.75;
    stroke-linecap: round;
}
.corner-top-left,
.corner-bottom-left {
    left: 8px;
}
.corner-top-right,
.corner-bottom-right {
    right: 8px;
}
.corner-top-left,
.corner-top-right {
    top: 8px;
}
.corner-bottom-left,
.corner-bottom-right {
    bottom: 8px;
}
.corner-top-right {
    scale: -1 1;
}
.corner-bottom-left {
    scale: 1 -1;
}
.corner-bottom-right {
    scale: -1 -1;
}
.corner-light {
    stroke: #edf1ed30;
}
.corner-cut {
    stroke: #4b534c57;
}
</style>
