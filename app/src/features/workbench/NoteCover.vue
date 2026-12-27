<script setup lang="ts">
import { useId } from 'vue'

defineProps<{ encrypted?: boolean }>()
const id = useId()
</script>

<template>
    <svg class="note-cover" :class="{ encrypted }" viewBox="0 0 42 48" aria-hidden="true" focusable="false">
        <defs>
            <linearGradient :id="id + '-cloth'" x2=".75" y2="1">
                <stop stop-color="white" stop-opacity=".32" />
                <stop offset=".45" stop-color="white" stop-opacity=".04" />
                <stop offset="1" stop-color="black" stop-opacity=".22" />
            </linearGradient>
            <linearGradient :id="id + '-spine'">
                <stop stop-opacity=".42" />
                <stop offset=".38" stop-color="white" stop-opacity=".26" />
                <stop offset=".84" stop-opacity=".09" />
                <stop offset="1" stop-opacity=".42" />
            </linearGradient>
            <linearGradient :id="id + '-gold'" x2=".3" y2="1">
                <stop stop-color="#fff6ce" />
                <stop offset=".46" stop-color="#ffdb86" />
                <stop offset="1" stop-color="#d4933d" />
            </linearGradient>
        </defs>
        <g transform="translate(3.5 2.5)">
            <!-- Back board, paper edges and ribbon. -->
            <rect x="4" y="4" width="31" height="36" rx="3.5" fill="currentColor" />
            <rect x="4" y="4" width="31" height="36" rx="3.5" fill="black" opacity=".32" />
            <path d="M3 32V5l28-3 2.5 3v30q0 3-3 3H6q-3 0-3-6" fill="#fff2d7" />
            <path d="M31 2l2.5 3v30L31 33ZM5 36h26" fill="#b9a991" stroke="#b9a991" stroke-width=".65" />
            <path d="M10 35v8l3-2 3 2v-8" fill="#d86144" />
            <!-- Rounded front board and pressed hinge. -->
            <rect width="31.5" height="35" rx="3.5" fill="currentColor" />
            <rect width="31.5" height="35" rx="3.5" :fill="'url(#' + id + '-cloth)'" />
            <path d="M5.5 0H4Q0 0 0 4v30q0 4 5.5 5.7Z" :fill="'url(#' + id + '-spine)'" />
            <path d="M6 .8h21.5q3 0 3 3M6 .8v33" fill="none" stroke="white" opacity=".32" />
            <path d="M5.5 34.5H28q3 0 3-3" fill="none" stroke="black" opacity=".24" />
            <g v-if="encrypted" :fill="'url(#' + id + '-gold)'">
                <rect
                    x="8.5"
                    y="3"
                    width="20"
                    height="29"
                    rx="2"
                    fill="none"
                    stroke="#ffe1a3"
                    opacity=".48"
                    stroke-width=".8"
                />
                <path d="M14 16v-3a4.5 4.5 0 0 1 9 0v3" fill="none" stroke="#ffe7a7" stroke-width="2.5" />
                <rect x="11.5" y="15" width="14" height="11" rx="2.5" fill="black" opacity=".36" />
                <rect x="11.5" y="14" width="14" height="11" rx="2.5" />
                <path d="M17.5 20a1.8 1.8 0 1 1 2 0l.4 2.4h-2.8Z" fill="#493423" />
            </g>
            <g v-else>
                <rect x="10" y="8.5" width="17" height="11" rx="1.5" fill="black" opacity=".22" />
                <rect x="10" y="7.5" width="17" height="11" rx="1.5" fill="#fff3d7" />
                <path
                    d="M13 11.5h11M13 14.5h7"
                    stroke="color-mix(in srgb, currentColor 62%, black)"
                    stroke-width="1.25"
                    stroke-linecap="round"
                />
            </g>
        </g>
    </svg>
</template>

<style scoped>
.note-cover {
    flex: none;
    block-size: calc(var(--home-note-height) - 8px);
    color: var(--zj-button-primary-surface);
    filter: drop-shadow(0 1px 1px rgb(0 0 0 / 22%));
}
.encrypted {
    color: color-mix(in srgb, var(--zj-button-primary-surface) 62%, black);
}
</style>
