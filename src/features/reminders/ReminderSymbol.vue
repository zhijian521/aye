<script setup lang="ts">
import type { ReminderKind } from '../../contracts/reminders'

defineProps<{ kind: ReminderKind | 'game' }>()
</script>

<template>
    <span class="symbol" aria-hidden="true">
        <svg
            viewBox="0 0 32 32"
            fill="none"
            stroke="currentColor"
            stroke-width="1.85"
            stroke-linecap="round"
            stroke-linejoin="round"
        >
            <g v-if="kind === 'alarm'">
                <path class="wash" d="M3 9a5.5 5.5 0 0 1 8-5zm26 0a5.5 5.5 0 0 0-8-5z" />
                <circle cx="16" cy="17" r="10.5" />
                <path d="M16 11v6l4 2M9 25l-2 3m16-3 2 3" />
                <circle cx="16" cy="17" r="1" fill="currentColor" />
            </g>
            <g v-else-if="kind === 'task'">
                <rect x="6" y="6" width="20" height="22" rx="4" />
                <rect x="11.5" y="3.5" width="9" height="5" rx="2.5" class="wash" />
                <path d="m11 18 3.5 3.5 7-8" stroke-width="2.5" />
            </g>
            <g v-else-if="kind === 'habit'">
                <path class="wash" d="M16 24C7 24 4 19 4 12c8 0 12 4 12 12ZM16 19c0-9 5-13 12-14 0 8-3 14-12 14Z" />
                <path d="M16 28v-9l6-7m-6 12-6-6" />
            </g>
            <g v-else>
                <path d="M5 22a10 10 0 0 1 8-14m5 1a10 10 0 1 1-8 18" />
                <path class="wash" d="M23 2q.8 6.2 7 7-6.2.8-7 7-.8-6.2-7-7 6.2-.8 7-7Z" />
                <path d="M3 25c-3-4 6-10 12-8m3 0c10-3 13-1 10 3-4 4-18 8-25 5Z" />
            </g>
        </svg>
    </span>
</template>

<style scoped>
.symbol {
    display: grid;
    place-items: center;
    flex: none;
    inline-size: 37px;
    block-size: 37px;
    color: var(--tone);
    border-radius: 12px;
    background: linear-gradient(
        140deg,
        color-mix(in srgb, currentColor 17%, transparent),
        color-mix(in srgb, currentColor 6%, transparent)
    );
    box-shadow: inset 0 0 0 1px color-mix(in srgb, currentColor 12%, transparent);
}
svg {
    inline-size: 25px;
    block-size: 25px;
}
.wash {
    fill: currentColor;
    fill-opacity: 0.22;
}
</style>
