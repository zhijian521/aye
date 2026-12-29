<script setup lang="ts">
import { useId } from 'vue'

defineProps<{ section: string }>()
const prefix = useId()
</script>

<template>
    <svg viewBox="0 0 36 36" width="28" height="28" aria-hidden="true">
        <g v-if="section === 'overdue'">
            <defs>
                <linearGradient :id="prefix + '-ag-red'" x2=".7" y2="1">
                    <stop stop-color="#ffaf82" />
                    <stop offset="1" stop-color="#db5d4d" />
                </linearGradient>
            </defs>

            <g transform="rotate(-12 18 18)" stroke-linecap="round">
                <path d="M11 27 8.5 31M25 27l2.5 4M16 5h4" stroke="#765550" stroke-width="3" />
                <path
                    d="M3.5 13C.5 5.5 9 1 13.5 5.5zM22.5 5.5C28 1 35.5 6 32.5 13z"
                    :fill="`url(#${prefix}-ag-red)`"
                    stroke="#c75d4b"
                    stroke-linejoin="round"
                />
                <circle cx="18" cy="18.5" r="12.4" :fill="`url(#${prefix}-ag-red)`" stroke="#bf5f55" />
                <circle cx="18" cy="18.5" r="9.7" fill="#fff6dd" stroke="#fff4dd" />
                <path d="M18 12.5v6l4 2.3" fill="none" stroke="#874e40" stroke-width="2.2" />
                <path d="M5 8q1.3-2.4 4-2.6M26 5.1q1.9-.2 3.5 1.5" stroke="#ffe7bf" fill="none" stroke-width="1.5" />
            </g>
        </g>
        <g v-else-if="section === 'soon'">
            <defs>
                <linearGradient :id="prefix + '-ag-sun'" x2=".65" y2="1">
                    <stop stop-color="#ffde72" />
                    <stop offset="1" stop-color="#f49b33" />
                </linearGradient>
                <linearGradient :id="prefix + '-ag-cloud'" x2=".5" y2="1">
                    <stop stop-color="#fff" />
                    <stop offset="1" stop-color="#c9e4ee" />
                </linearGradient>
            </defs>

            <path
                d="M15 2v3M5.6 6l2 2M2 15h3m.5 9 2-2M24 6l-2 2m6 7h-3"
                stroke="#efa536"
                stroke-width="2.5"
                stroke-linecap="round"
            />
            <circle cx="15" cy="15" r="8.2" stroke="#efac37" :fill="`url(#${prefix}-ag-sun)`" />
            <path d="M10.5 14q1-3.6 4.7-4.4" stroke="#fff4ad" stroke-width="2" fill="none" stroke-linecap="round" />
            <path
                d="M13 30C6 30 6 21 13 20.4c1-8.2 13-9.3 15-1.2 8-.1 8.8 10.8 1.5 10.8z"
                stroke="#a0bfd4"
                :fill="`url(#${prefix}-ag-cloud)`"
            />
            <path d="M16 20q1.4-3.2 4.4-3.4" stroke="#fff" fill="none" stroke-width="2" stroke-linecap="round" />
        </g>
        <g v-else-if="section === 'later'">
            <defs>
                <linearGradient :id="prefix + '-ag-blue'" x2=".2" y2="1">
                    <stop stop-color="#addbf8" />
                    <stop offset="1" stop-color="#5484d1" />
                </linearGradient>
            </defs>

            <path
                d="m3 14 28-9-9 25-6-8-5 5 .7-9Z"
                fill="#678acd"
                stroke="#597dc3"
                stroke-width="2"
                stroke-linejoin="round"
            />
            <path d="m3 14 28-9-19 13Z" fill="#bfdeff" />
            <path d="M31 5 15 20l7 10Z" :fill="`url(#${prefix}-ag-blue)`" />
            <path d="M15 20 31 5l-9 25Z" :fill="`url(#${prefix}-ag-blue)`" />
            <path d="m11 27 4-7 3 3Z" fill="#4664a2" />
            <path d="m6 23-3 3m14 2-4 4" stroke="#7fa5e1" stroke-width="2" stroke-linecap="round" />
        </g>
        <g v-else-if="section === 'unscheduled'">
            <defs>
                <linearGradient :id="prefix + '-ag-paper'" x2=".5" y2="1">
                    <stop stop-color="#ebe4ff" />
                    <stop offset="1" stop-color="#ad95dd" />
                </linearGradient>
            </defs>

            <g transform="rotate(-7 18 18)">
                <path d="M4 12q0-4 4-4h6l3 3h11q4 0 4 4v12H4Z" fill="#866ab8" />
                <rect
                    x="9"
                    y="6"
                    width="18"
                    height="20"
                    rx="2.5"
                    fill="#fbf8ff"
                    stroke="#c9b9e8"
                    transform="rotate(13 18 18)"
                />
                <path d="M14 11l8 1.7m-9 2 6 1" stroke="#bcabe3" stroke-width="1.6" stroke-linecap="round" />
                <path
                    d="M3 16h11l2 3h6l2-3h9l-1.5 11q-.4 3-4 3h-19q-3.6 0-4-3Z"
                    :fill="`url(#${prefix}-ag-paper)`"
                    stroke="#a589cf"
                />
                <path d="M15 24h6" stroke="#f9f5ff" stroke-width="2" stroke-linecap="round" />
            </g>
        </g>
        <g v-else-if="section === 'completed'">
            <defs>
                <linearGradient :id="prefix + '-ag-green'" x2=".8" y2="1">
                    <stop stop-color="#a9db9d" />
                    <stop offset="1" stop-color="#3a936e" />
                </linearGradient>
            </defs>

            <g transform="rotate(8 18 18)">
                <path d="m12 22-3 11 8-4 2-6 4 8 6 1-5-12" fill="#47967a" />
                <path
                    d="M18 3l4 2 5 .5 1.5 4.5 3 4-1.8 4.7-.8 5.1-4.8 1.6-4.1 3.1-4.7-1.6-5-.3L8 22l-3-4.4 1.5-4.8.6-4.6 5-2.1z"
                    :fill="`url(#${prefix}-ag-green)`"
                    stroke="#549d77"
                />
                <path
                    d="m12 16 4.5 4.3 7-9"
                    stroke="#f5ffed"
                    stroke-width="3.2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    fill="none"
                />
            </g>
        </g>
    </svg>
</template>
