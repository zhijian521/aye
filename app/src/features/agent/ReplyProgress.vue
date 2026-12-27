<script setup lang="ts">
import { t } from '../../localization'
</script>

<template>
    <span class="reply-progress" role="status">
        {{ t('agent.chat.thinking') }}
        <span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>
    </span>
</template>

<style scoped>
.reply-progress,
.dots {
    display: inline-flex;
    align-items: center;
    gap: 6px;
}
.reply-progress {
    justify-self: start;
    min-block-size: 1.75em;
    color: var(--zj-heading-muted);
    font-size: var(--zj-text-body);
    user-select: none;
}
.dots {
    gap: 3px;
}
.dots i {
    inline-size: 4px;
    block-size: 4px;
    border-radius: 50%;
    background: currentColor;
}
@media (prefers-reduced-motion: no-preference) {
    .dots i {
        animation: thinking 1.2s ease-in-out infinite;
    }
    .dots i:nth-child(2) {
        animation-delay: 150ms;
    }
    .dots i:nth-child(3) {
        animation-delay: 300ms;
    }
}
@keyframes thinking {
    0%,
    60%,
    100% {
        opacity: 0.35;
    }
    30% {
        opacity: 1;
    }
}
</style>
