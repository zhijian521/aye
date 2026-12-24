<script setup lang="ts">
import { ChevronDownIcon } from './icons'

defineProps<{
    name: string
    email?: string
    description?: string
    avatar?: string
    menuOpen?: boolean
    compact?: boolean
}>()
const emit = defineEmits<{ toggle: [] }>()
</script>

<template>
    <div class="profile" :class="{ 'is-compact': compact }">
        <span class="avatar">
            <img v-if="avatar" :src="avatar" alt="" />
            <span v-else aria-hidden="true">{{ name.trim().slice(0, 1) }}</span>
        </span>
        <div class="profile-copy">
            <button v-if="$slots.menu" type="button" :aria-expanded="!!menuOpen" @click="emit('toggle')">
                {{ name }} <ChevronDownIcon class="zj-icon chevron" aria-hidden="true" />
            </button>
            <strong v-else>{{ name }}</strong>
            <div v-if="description || email" class="profile-description">{{ description || email }}</div>
            <slot name="menu" />
        </div>
        <div v-if="$slots.actions" class="profile-actions"><slot name="actions" /></div>
    </div>
</template>

<style scoped>
.profile {
    display: flex;
    align-items: center;
    gap: 11px;
    min-width: 0;
}
.avatar {
    display: grid;
    width: 38px;
    height: 38px;
    place-items: center;
    flex: none;
    overflow: hidden;
    border-radius: 50%;
    background: var(--zj-inverse-surface, #292929);
    color: var(--zj-inverse-ink, #e4e4e4);
    box-shadow: 0 4px 6px #1a1a1a56;
}
.profile-actions {
    display: flex;
    flex: none;
    margin-inline-start: auto;
}
.profile.is-compact {
    gap: 7px;
}
.is-compact .avatar {
    width: 22px;
    height: 22px;
    font-size: 11px;
    box-shadow: 0 1px 3px #1a1a1a56;
}
.avatar img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
}
.profile-copy {
    min-width: 0;
    position: relative;
    line-height: 1.17;
}
.profile-copy button,
.profile-copy strong {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 0;
    border: 0;
    background: none;
    font-size: calc(var(--zj-text-control, 13px) + 0.5px);
    font-weight: 400;
}
.is-compact .profile-copy :is(button, strong) {
    font-size: var(--zj-text-caption, 12px);
}
.is-compact .profile-copy strong {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.profile-copy .chevron {
    width: 10px;
    height: 10px;
    transition: rotate var(--zj-motion-fast, 140ms) ease-out;
}
.profile-copy button[aria-expanded='true'] .chevron {
    rotate: 180deg;
}
.profile-description {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--zj-text-caption, 12px);
    color: var(--zj-muted);
}
</style>
