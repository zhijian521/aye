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
    justify-content: center;
    gap: 8px;
    margin-top: 12px;
}
.is-page {
    padding-block: 44px;
    font-size: var(--zj-text-body, 14px);
}
.is-page .empty-icon {
    margin-bottom: 14px;
}
.is-page .empty-icon :slotted(.zj-icon),
.is-page .empty-icon .zj-icon {
    width: 32px;
    height: 32px;
    color: var(--zj-button-primary-surface);
}
.is-page .empty-description {
    margin-top: 6px;
    font-size: var(--zj-text-caption, 12px);
}
</style>
