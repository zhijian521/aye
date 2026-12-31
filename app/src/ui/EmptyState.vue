<script setup lang="ts">
import type { Component } from 'vue'

/**
 * 空状态。默认用于卡片和列表内部的紧凑样式；
 * `variant="page"` 用于整页没有内容时：大图标、正文大小的标题和一个主操作。
 */
defineProps<{ title: string; description?: string; icon?: Component; variant?: 'page' }>()
</script>

<template>
    <div class="empty-state" :class="{ 'is-page': variant === 'page' }">
        <div v-if="$slots.icon || icon" class="empty-icon">
            <slot name="icon">
                <component :is="icon" v-if="icon" class="zj-icon" aria-hidden="true" />
            </slot>
        </div>
        <p class="empty-title">{{ title }}</p>
        <p v-if="description" class="empty-description">{{ description }}</p>
        <div v-if="$slots.actions" class="empty-actions"><slot name="actions" /></div>
    </div>
</template>

<style scoped>
.empty-state {
    min-width: 0;
    color: var(--zj-muted);
    text-align: center;
    font-size: var(--zj-text-caption, 12px);
    overflow-wrap: anywhere;
}
.empty-title,
.empty-description {
    margin: 0;
}
.empty-icon {
    display: grid;
    place-items: center;
    margin-bottom: 7px;
}
.empty-icon :slotted(.zj-icon),
.empty-icon .zj-icon {
    width: 21px;
    height: 21px;
}
.empty-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
    margin-top: 12px;
}
.is-page {
    padding-block: clamp(28px, 5vh, 44px);
    font-size: var(--zj-text-body, 14px);
}
.is-page .empty-title {
    color: var(--zj-ink);
}
.is-page .empty-icon {
    --_accent: var(--zj-button-primary-surface, currentColor);
    position: relative;
    isolation: isolate;
    inline-size: 56px;
    block-size: 56px;
    margin: 0 auto 14px;
    border-radius: calc(var(--zj-radius, 10px) + 7px);
    background: linear-gradient(145deg, var(--zj-surface), color-mix(in srgb, var(--_accent) 9%, var(--zj-surface)));
    box-shadow: var(--zj-shadow-sm);
}
.is-page .empty-icon::before {
    content: '';
    position: absolute;
    z-index: -1;
    inset: -1px;
    border: 1px solid color-mix(in srgb, var(--_accent) 21%, transparent);
    border-radius: inherit;
    transform: rotate(-12deg);
    pointer-events: none;
}
.is-page .empty-icon :slotted(.zj-icon),
.is-page .empty-icon .zj-icon {
    width: 32px;
    height: 32px;
    color: color-mix(in srgb, var(--_accent) 72%, var(--zj-ink));
}
.is-page .empty-description {
    margin-top: 6px;
    font-size: var(--zj-text-caption, 12px);
}
</style>
