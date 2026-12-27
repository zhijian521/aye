<script setup lang="ts">
import { onMounted, useTemplateRef } from 'vue'
import { petShortcuts, type PetMenuLabels, type PetShortcut } from '../../desktop/pet'
import { AgentIcon, AlarmClockIcon, ChecklistIcon, NotebookIcon, SearchIcon, SettingsIcon } from '../../ui/icons'

const props = defineProps<{ labels: PetMenuLabels; keyboard: boolean }>()
const emit = defineEmits<{ select: [action?: PetShortcut] }>()
const icons = {
    note: NotebookIcon,
    todo: ChecklistIcon,
    search: SearchIcon,
    chat: AgentIcon,
    reminder: AlarmClockIcon,
    settings: SettingsIcon,
}
const ring = useTemplateRef<HTMLElement>('ring')

function navigate(event: KeyboardEvent) {
    const buttons = Array.from(ring.value!.querySelectorAll('button'))
    const current = buttons.findIndex((button) => button === document.activeElement)
    const last = buttons.length - 1
    let next: number
    const key = event.key === 'Tab' ? (event.shiftKey ? 'ArrowLeft' : 'ArrowRight') : event.key
    if (key === 'Home') next = 0
    else if (key === 'End') next = last
    else if (key === 'ArrowLeft' || key === 'ArrowUp') next = current <= 0 ? last : current - 1
    else if (key === 'ArrowRight' || key === 'ArrowDown') next = (current + 1) % buttons.length
    else return
    event.preventDefault()
    buttons[next].focus()
}

onMounted(() => {
    const menu = ring.value!
    const target = props.keyboard ? menu.querySelector('button')! : menu
    target.focus({ preventScroll: true })
})
</script>

<template>
    <div
        ref="ring"
        class="paw-menu"
        role="menu"
        :aria-label="labels.title"
        tabindex="-1"
        @keydown="navigate"
        @click.self="emit('select')"
    >
        <svg class="orbit" viewBox="0 0 336 336" aria-hidden="true">
            <circle cx="168" cy="168" r="108" />
            <path
                v-for="i in 6"
                :key="i"
                :transform="`rotate(${i * 60} 168 168)`"
                d="M276 161 Q277 167 282 168 Q277 169 276 175 Q275 169 270 168 Q275 167 276 161Z"
            />
        </svg>
        <button
            v-for="(action, index) in petShortcuts"
            :key="action"
            type="button"
            class="paw"
            role="menuitem"
            :style="{ '--i': index }"
            tabindex="-1"
            :aria-label="labels.actions[index]"
            @click="emit('select', action)"
        >
            <span class="paw-art">
                <svg class="print" viewBox="0 0 96 88" aria-hidden="true">
                    <path
                        class="fur"
                        d="M5 45C-1 35 3 19 17 20C19 20 21 21 22 22C20 4 38-4 48 10C58-4 76 4 74 22C75 21 77 20 79 20
            C93 19 97 35 91 45C89 49 86 51 84 52C95 71 81 89 60 84Q48 81 36 84C15 89 1 71 12 52C10 51 7 49 5 45Z"
                    />
                    <g class="beans">
                        <ellipse cx="16" cy="36" rx="8" ry="11" transform="rotate(-24 16 36)" />
                        <ellipse cx="36" cy="19" rx="8.5" ry="11.5" transform="rotate(-9 36 19)" />
                        <ellipse cx="60" cy="19" rx="8.5" ry="11.5" transform="rotate(9 60 19)" />
                        <ellipse cx="80" cy="36" rx="8" ry="11" transform="rotate(24 80 36)" />
                    </g>
                    <path class="glints" d="M11 33Q10 30 13 29M32 16Q32 13 35 12M57 16Q57 13 60 12M78 32Q79 29 82 29" />
                    <path
                        class="pad"
                        d="M48 33C60 33 65 39 69 47C73 54 83 55 83 65C83 77 72 81 60 79Q48 76 36 79
            C24 81 13 77 13 65C13 55 23 54 27 47C31 39 36 33 48 33Z"
                    />
                </svg>
                <span class="caption"><component :is="icons[action]" />{{ labels.captions[index] }}</span>
            </span>
        </button>
    </div>
</template>

<style scoped>
.paw-menu {
    --fur: var(--pet-edge);
    --rim: color-mix(in srgb, var(--zj-ink) 24%, var(--fur));
    --pad: color-mix(in srgb, var(--fur) 47%, var(--pet-pink));
    --print-shadow: drop-shadow(0 3px 4px rgb(26 15 11 / 24%));
    position: absolute;
    inset: 0;
    pointer-events: auto;
    user-select: none;
    outline: none;
}
:root[data-aye-mode='dark'] .paw-menu {
    --fur: var(--zj-select-menu);
    --rim: color-mix(in srgb, var(--zj-ink) 58%, var(--fur));
    --pad: color-mix(in srgb, var(--fur) 85%, var(--pet-pink));
    --print-shadow: drop-shadow(0 3px 5px rgb(0 0 0 / 44%));
}
.orbit,
.print {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    filter: var(--print-shadow);
}
.orbit circle {
    fill: none;
    stroke: var(--fur);
    stroke-width: 2;
    stroke-dasharray: 2 6;
    stroke-linecap: round;
}
.orbit path {
    fill: var(--pet-eye);
    stroke: var(--fur);
    stroke-width: 1.5;
}
.paw {
    --angle: calc(var(--i) * 60deg);
    --dx: calc(sin(var(--angle)) * 32cqmin);
    --dy: calc(cos(var(--angle)) * -32cqmin);
    --tilt: calc(sin(var(--angle)) * 8deg);
    position: absolute;
    top: calc(50% + var(--dy));
    left: calc(50% + var(--dx));
    width: 25.75%;
    aspect-ratio: 96 / 88;
    translate: -50% -50%;
    border: none;
    padding: 0;
    background: none;
    outline: none;
    border-radius: 46%;
    color: var(--zj-ink);
    touch-action: manipulation;
}
.paw-art {
    position: absolute;
    inset: 0;
    pointer-events: none;
}
.print {
    rotate: var(--tilt);
}
.fur {
    fill: var(--fur);
    stroke: var(--rim);
    stroke-width: 1.5;
}
.pad {
    fill: var(--pad);
}
.beans {
    fill: var(--pet-bean);
}
.glints {
    fill: none;
    stroke: white;
    stroke-width: 2.4;
    stroke-linecap: round;
    opacity: 0.58;
}
.caption {
    position: absolute;
    inset: 39% 12% 10%;
    display: grid;
    place-content: center;
    justify-items: center;
    font: 400 clamp(11px, var(--zj-text-caption), 4.35cqmin)/1.18 var(--zj-font);
    white-space: nowrap;
    pointer-events: none;
    --zj-icon-accent: currentColor;
}
.caption :deep(svg) {
    width: 5.6cqmin;
    height: 5.6cqmin;
}
.paw:is(:hover, :focus-visible) {
    --pad: var(--zj-button-primary-surface);
    --rim: var(--zj-focus);
    color: var(--zj-button-primary-ink);
}
.paw:focus-visible .fur {
    stroke-width: 3;
}
.paw:active {
    --pad: var(--zj-button-primary-pressed);
}
.paw-menu.is-closing {
    pointer-events: none;
}
@media (prefers-reduced-motion: reduce) {
    .paw-menu.is-closing {
        opacity: 0;
    }
}
@media (prefers-reduced-motion: no-preference) {
    /* 图案以猫为轴旋转，按钮命中区始终留在最终位置。 */
    .paw-art {
        transform-origin: calc(50% - var(--dx)) calc(50% - var(--dy));
        transition:
            transform 255ms cubic-bezier(0.18, 0.72, 0.28, 1.12),
            opacity 150ms ease-out;
        transition-delay: calc(var(--i) * 35ms);
    }
    .orbit {
        transition:
            transform 390ms ease-out,
            opacity 240ms ease-out;
    }
    .paw-menu.is-closing .paw-art,
    .paw-menu.is-closing .orbit {
        opacity: 0;
        transform: rotate(-56deg) scale(0.38);
        transition:
            transform 155ms ease-in,
            opacity 135ms ease-out;
        transition-delay: calc((5 - var(--i, 5)) * 21ms);
    }
    @starting-style {
        .paw-art,
        .orbit {
            opacity: 0;
            transform: rotate(-56deg) scale(0.38);
        }
    }
    .paw {
        transition:
            scale 130ms ease,
            color 130ms ease;
    }
    .print {
        transition: rotate 145ms ease;
    }
    .pad {
        transition: fill 145ms ease;
    }
    .paw:is(:hover, :focus-visible) {
        scale: 1.07;
    }
    .paw:is(:hover, :focus-visible) .print {
        rotate: 0deg;
    }
    .paw:active {
        scale: 0.97;
    }
}
@media (forced-colors: active) {
    .print,
    .orbit {
        filter: none;
    }
    .fur {
        fill: Canvas;
        stroke: ButtonText;
    }
    .pad {
        fill: Canvas;
    }
    .beans {
        fill: ButtonText;
    }
    .paw:is(:hover, :focus-visible) .fur {
        stroke: Highlight;
        stroke-width: 4;
    }
}
</style>
