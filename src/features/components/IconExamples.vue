<script setup lang="ts">
import { computed, type Component } from 'vue'
import { t } from '../../localization'

import { ZhijianIcons } from '../../ui'

type IconPreview = { name: string; icon: Component; label?: string; orientation?: 'mirrored' }

const icons = computed(() =>
    Object.entries(ZhijianIcons)
        .sort(([left], [right]) => left.localeCompare(right, 'en'))
        .flatMap<IconPreview>(([name, icon]) => {
            if (name === 'SidebarToggleIcon')
                return [
                    { name, icon, label: t('components.icons.expanded') },
                    { name, icon, label: t('components.icons.collapsed'), orientation: 'mirrored' },
                ]
            return [{ name, icon }]
        }),
)
</script>

<template>
    <ul class="icon-grid" :aria-label="t('components.icons.list')">
        <li v-for="{ name, icon, label, orientation } in icons" :key="`${name}:${orientation ?? ''}`">
            <component :is="icon" class="zj-icon" :class="orientation" aria-hidden="true" />
            <span v-if="label" class="icon-label">{{ label }}</span>
            <code>{{ name }}</code>
        </li>
    </ul>
</template>

<style scoped>
.icon-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 122px), 1fr));
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
    --zj-icon-outline: var(--zj-sidebar-icon-outline);
    --zj-icon-detail: var(--zj-sidebar-icon-detail);
}
.icon-grid li {
    display: grid;
    justify-items: center;
    align-content: center;
    gap: 7px;
    min-inline-size: 0;
    min-block-size: 68px;
    padding: 7px 5px;
    border: 1px solid var(--zj-border);
    border-radius: 7px;
    text-align: center;
}
.icon-grid .zj-icon {
    inline-size: 23px;
    block-size: 23px;
}
.icon-grid code {
    font:
        400 11px/1.4 Consolas,
        monospace;
    overflow-wrap: anywhere;
}
.icon-label {
    font-size: var(--zj-text-caption, 12px);
    overflow-wrap: anywhere;
}
.mirrored {
    scale: -1 1;
}
</style>
