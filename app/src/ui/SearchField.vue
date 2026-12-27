<script setup lang="ts">
import { SearchIcon } from './icons'

const model = defineModel<string>({ required: true })
withDefaults(
    defineProps<{ label: string; placeholder?: string; maxlength?: number; variant?: 'inset' | 'outline' }>(),
    {
        placeholder: 'Search',
        variant: 'inset',
    },
)
</script>

<template>
    <label class="search-field" :class="`is-${variant}`">
        <SearchIcon class="zj-icon" aria-hidden="true" />
        <input v-model="model" type="search" :aria-label="label" :placeholder="placeholder" :maxlength="maxlength" />
    </label>
</template>

<style scoped>
.search-field {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 35px;
    padding-inline: 10px;
    border-radius: var(--zj-radius);
    color: var(--zj-ink);
    border: 1px solid transparent;
    transition:
        background-color var(--zj-motion-fast, 140ms) ease-out,
        box-shadow var(--zj-motion-fast, 140ms) ease-out;
}
.is-inset {
    padding-inline: 9px;
    background-color: var(--zj-search-inset, #191a1a0d);
    box-shadow: var(
        --zj-inset-shadow,
        inset 0 1px 2px #27272726,
        inset -1px 0 1px #27272722,
        inset 0 -1px 1px #f5f8f432,
        -1px 1px 1px #f4f6f436
    );
}
.is-outline {
    background-color: var(--zj-search-outline, transparent);
    border: 1px dotted #565b5751;
}
.search-field:focus-within {
    outline: none;
    border-color: transparent;
    background-color: var(--zj-search-focus, #e9f1ed56);
    box-shadow: none;
}
input {
    width: 100%;
    min-width: 0;
    border: 0;
    outline: none;
    color: inherit;
    background: transparent;
    padding: 0;
    font-size: var(--zj-text-caption, 12px);
}
.search-field input:focus-visible {
    outline: none;
}
input::placeholder {
    color: var(--zj-muted);
    opacity: 1;
}
@media (forced-colors: active) {
    .search-field:focus-within {
        outline: 2px solid Highlight;
        outline-offset: 1px;
    }
}
</style>
