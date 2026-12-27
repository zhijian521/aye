<script setup lang="ts">
import { t } from '../../localization'
import { ZhijianIcons } from '../../ui'

defineProps<{
    label: string
    items: readonly { id: string; title: string; status?: string; pinned?: boolean }[]
    selected?: string
    disabled?: boolean
    empty?: string
}>()
const emit = defineEmits<{ select: [id: string]; menu: [event: MouseEvent | KeyboardEvent, id: string] }>()
</script>

<template>
    <ul v-if="items.length || empty || $slots.actions" class="session-links agent-branch" :aria-label="label">
        <li v-if="!items.length && empty" class="session-empty">{{ empty }}</li>
        <li v-for="item in items" :key="item.id" class="session-row" :class="{ 'is-current': selected === item.id }">
            <button
                type="button"
                class="session-link"
                :disabled="disabled"
                :title="item.title"
                :data-session-id="item.id"
                :aria-current="selected === item.id ? 'true' : undefined"
                @click="emit('select', item.id)"
                @contextmenu="emit('menu', $event, item.id)"
                @keydown="emit('menu', $event, item.id)"
            >
                <ZhijianIcons.MapPinIcon
                    v-if="item.pinned"
                    class="zj-icon session-pin"
                    :title="t('agent.nav.pinned')"
                    aria-hidden="true"
                />
                <span class="session-title">{{ item.title }}</span>
                <small v-if="item.status" class="session-status" :title="item.status">{{ item.status }}</small>
                <ZhijianIcons.CheckIcon v-if="selected === item.id" class="zj-icon session-check" aria-hidden="true" />
            </button>
            <slot name="item-actions" :id="item.id" :title="item.title" />
        </li>
        <li v-if="$slots.actions" class="session-actions"><slot name="actions" /></li>
    </ul>
</template>

<style scoped>
.session-links {
    display: grid;
    min-inline-size: 0;
    margin: 0;
    padding: 0;
    list-style: none;
}
.session-links > li {
    min-inline-size: 0;
}
.session-link,
.session-empty {
    min-block-size: var(--zj-control-height);
    padding: var(--zj-space-xs) var(--zj-space-sm);
    color: var(--zj-ink);
    font-size: calc((var(--zj-text-control) + var(--zj-text-caption)) / 2);
    font-weight: 400;
}
.session-row {
    position: relative;
    display: flex;
    align-items: center;
    border-radius: var(--zj-radius);
}
.session-pin {
    flex: none;
    inline-size: 12px;
    block-size: 12px;
}
.session-link {
    display: flex;
    align-items: center;
    gap: 5px;
    inline-size: 100%;
    min-inline-size: 0;
    border: 0;
    border-radius: var(--zj-radius);
    background: transparent;
    text-align: start;
}
.session-link:disabled {
    opacity: 0.55;
}
.session-row:is(:hover, :has([aria-expanded='true'])) {
    background: var(--zj-panel-quiet-background);
}
.session-row::before {
    content: '';
    position: absolute;
    inset-inline-start: calc(-1 * var(--branch-gap) - 1px);
    inline-size: calc(var(--branch-gap) - 1px);
    block-size: 1px;
    background: var(--zj-border);
    pointer-events: none;
}
.session-row.is-current {
    background: var(--zj-panel-quiet-background);
    box-shadow: inset 0 0 0 1px var(--zj-border);
}
.session-row.is-current::before {
    inset-inline-start: calc(-1 * var(--branch-gap) - 4px);
    inline-size: 7px;
    block-size: 7px;
    border-radius: 50%;
    background: var(--zj-sidebar-icon-detail);
}
.session-check {
    flex: none;
    inline-size: 14px;
    block-size: 14px;
    color: var(--zj-sidebar-icon-detail);
}
.session-title {
    flex: 1;
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.session-status {
    max-inline-size: 48%;
    overflow: hidden;
    color: var(--zj-muted);
    font-size: var(--zj-text-fine, 11px);
    text-overflow: ellipsis;
    white-space: nowrap;
}
.session-empty {
    display: flex;
    align-items: center;
    font-size: var(--zj-text-caption);
    color: var(--zj-muted);
}
.session-actions {
    padding-inline-start: 3px;
}
@media (max-width: 760px) {
    .session-link {
        font-size: var(--zj-text-caption);
        padding-inline: var(--zj-space-xs);
    }
}
@media (forced-colors: active) {
    .session-row.is-current {
        outline: 1px solid Highlight;
        outline-offset: -1px;
    }
}
</style>
