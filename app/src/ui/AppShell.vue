<script setup lang="ts">
import { useTemplateRef } from 'vue'

withDefaults(
    defineProps<{
        sidebarOpen?: boolean
        keepSidebarMounted?: boolean
        contentTag?: 'main' | 'div'
        headerPlacement?: 'full' | 'content'
    }>(),
    {
        sidebarOpen: true,
        contentTag: 'main',
        headerPlacement: 'full',
    },
)

const sidebar = useTemplateRef<HTMLElement>('sidebar')

function scrollSidebarToTop() {
    sidebar.value?.scrollTo(0, 0)
}

defineExpose({ scrollSidebarToTop })
</script>

<template>
    <div class="zhijian-ui app-shell">
        <div v-if="$slots.rail" class="shell-rail"><slot name="rail" /></div>
        <div
            class="shell-window"
            :class="{
                'sidebar-open': sidebarOpen && $slots.sidebar,
                'has-header': $slots.header,
                'has-content-header': $slots.header && headerPlacement === 'content',
            }"
        >
            <div v-if="$slots.header" class="shell-header"><slot name="header" /></div>
            <aside
                ref="sidebar"
                v-if="(sidebarOpen || keepSidebarMounted) && $slots.sidebar"
                class="shell-sidebar"
                :inert="!sidebarOpen"
            >
                <slot name="sidebar" />
            </aside>
            <component :is="contentTag" class="shell-main"><slot /></component>
        </div>
    </div>
</template>

<style scoped>
@property --_zj-shell-sidebar-open {
    syntax: '<number>';
    inherits: false;
    initial-value: 0;
}

.app-shell {
    display: flex;
    gap: var(--zj-shell-gap, 8px);
    --_zj-shell-default-height: 680px;
    min-height: var(--zj-shell-height, var(--_zj-shell-default-height));
}

.shell-rail {
    width: var(--zj-rail-width, 58px);
    flex: none;
}
.shell-window {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    flex: 1;
    min-width: 0;
    background: var(--zj-surface);
    border-radius: var(--zj-radius-shell, 18px);
    box-shadow:
        inset 0 1px 1px #ffffff30,
        var(--zj-gutter-shadow, 0 22px 50px #24242435);
    overflow: hidden;
}
.shell-window.sidebar-open {
    grid-template-columns: var(--zj-sidebar-width, 276px) minmax(0, 1fr);
}
.shell-window.has-header {
    grid-template-rows: auto minmax(0, 1fr);
}
.shell-header {
    grid-column: 1 / -1;
    min-width: 0;
}
.shell-sidebar {
    min-width: 0;
}
.shell-sidebar[inert] {
    display: none;
}
.shell-main {
    min-width: 0;
    margin: 4.5px 4.5px 4.5px 0;
    border-radius: 9px;
    background: var(--zj-main-surface, #a3a3a3);
    box-shadow:
        -1px 0 1px #ffffff20,
        inset 1px 0 #ffffff0a,
        inset 0 1px 2px #2b2b2b1a,
        inset -1px -1px 1px #ffffff3b;
}
.shell-window:not(.sidebar-open) .shell-main {
    margin-left: 4.5px;
}

/* Content-column toolbar: the toolbar and panel use one inset, independent of the sidebar. */
.shell-window.has-content-header {
    /* Animate the open state so a viewport resize can apply the new width immediately. */
    grid-template-columns: calc(var(--zj-sidebar-width, 276px) * var(--_zj-shell-sidebar-open, 0)) minmax(0, 1fr);
    transition: --_zj-shell-sidebar-open var(--zj-motion-enter) var(--zj-motion-ease);
}
.shell-window.has-content-header.sidebar-open {
    --_zj-shell-sidebar-open: 1;
}
.has-content-header > .shell-header {
    grid-area: 1 / 2 / 2 / 3;
    margin-inline: var(--zj-shell-content-inset, 12px);
}
.has-content-header > .shell-sidebar {
    grid-area: 1 / 1 / -1 / 2;
    inline-size: var(--zj-sidebar-width, 276px);
    min-height: 0;
    overflow: auto;
    scrollbar-width: none;
    clip-path: inset(0);
    transition:
        clip-path var(--zj-motion-enter) var(--zj-motion-ease),
        opacity var(--zj-motion-enter) var(--zj-motion-ease);
}
.has-content-header > .shell-sidebar[inert] {
    display: block;
    clip-path: inset(0 100% 0 0);
    opacity: 0;
}
.shell-window.has-content-header > .shell-main {
    grid-area: 2 / 2 / 3 / 3;
    min-height: 0;
    margin: var(--zj-shell-content-inset, 12px);
    margin-block-start: var(--zj-shell-toolbar-gap, 6px);
    border-radius: var(--zj-shell-content-radius, 13px);
    overflow: hidden;
}

@media (max-width: 760px) {
    .app-shell {
        --_zj-shell-default-height: auto;
    }
    .shell-window.sidebar-open:not(.has-content-header) {
        grid-template-columns: minmax(0, 1fr);
    }
    .shell-window.has-header.sidebar-open:not(.has-content-header) {
        grid-template-rows: auto auto minmax(0, 1fr);
    }
    .shell-main {
        margin-left: 4.5px;
    }
}
</style>
