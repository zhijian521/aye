<script setup lang="ts">
import { computed } from 'vue'

import { t } from '../localization'
import { ProfileHeader } from '../ui'
import userAvatar from './user-avatar.png'

const props = defineProps<{ user?: { username: string; nickname: string; avatar: string | null }; compact?: boolean }>()
const emit = defineEmits<{ activate: [] }>()
const name = computed(() => props.user?.nickname ?? t('shell.localProfile'))
const label = computed(() => (props.user ? t('shell.myAccount', { name: name.value }) : t('shell.signIn')))
const username = computed(() => (props.user ? `@${props.user.username}` : undefined))
</script>

<template>
    <button
        type="button"
        class="profile-entry"
        :class="{ 'compact zj-enter': compact }"
        :aria-label="label"
        :title="username"
        @click="emit('activate')"
    >
        <ProfileHeader
            :name="name"
            :avatar="user?.avatar ?? userAvatar"
            :description="compact ? undefined : (username ?? t('shell.guest'))"
            :compact="compact"
        />
    </button>
</template>

<style scoped>
.profile-entry {
    display: block;
    max-inline-size: 100%;
    min-inline-size: 0;
    padding: 3px 6px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: inherit;
    text-align: start;
    cursor: pointer;
}
.profile-entry:is(:hover, :focus-visible) {
    background: var(--zj-control-track);
}
.zhijian-ui .profile-entry:focus-visible {
    outline-color: transparent;
}
.profile-entry:focus-visible :deep(.profile-copy strong) {
    text-decoration: underline 1px;
    text-decoration-color: var(--zj-focus);
    text-underline-offset: 3px;
}
@media (forced-colors: active) {
    .zhijian-ui .profile-entry:focus-visible {
        outline-color: Highlight;
    }
}
.profile-entry :deep(.profile-copy strong) {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.profile-entry.compact {
    max-inline-size: min(12rem, 40%);
}
/* Center the visible glyphs without moving the avatar or changing the button insets. */
.profile-entry.compact :deep(.profile-copy strong) {
    translate: 0 0.5px;
}
</style>
