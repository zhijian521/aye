<script setup lang="ts">
import { useTemplateRef } from 'vue'

import { SettingsIcon } from './icons'
import RailFlyout from './RailFlyout.vue'
import { useSelectionIndicator } from './selection-indicator'
import { vTooltip } from './tooltip'
import type { NavigationItem, RailFlyoutMenu } from './types'

const model = defineModel<string>({ required: true })
withDefaults(
    defineProps<{
        items: readonly NavigationItem[]
        navigationLabel?: string
        primaryCaption?: string
        settingsCaption?: string
        showSettings?: boolean
        settingsLabel?: string
        settingsActive?: boolean
        currentKind?: 'page' | 'location'
        flyouts?: Readonly<Record<string, RailFlyoutMenu>>
        settingsFlyout?: RailFlyoutMenu
    }>(),
    { settingsLabel: 'Settings', navigationLabel: 'Primary navigation', currentKind: 'page' },
)
const emit = defineEmits<{
    settings: []
    prepare: [id: string]
    select: [id: string]
    subselect: [id: string, childId: string]
    'settings-subselect': [childId: string]
}>()

const track = useTemplateRef<HTMLElement>('track')
const indicator = useSelectionIndicator(track, '.rail-entry, .rail-brand', '.rail-entry[aria-current]')

function select(id: string) {
    model.value = id
    emit('select', id)
}
</script>

<template>
    <nav class="rail" :aria-label="navigationLabel">
        <div class="rail-upper" :class="{ 'has-caption': primaryCaption }">
            <div ref="track" class="rail-nav" :class="{ 'has-indicator': indicator }">
                <span
                    v-if="indicator"
                    class="zj-selection-indicator rail-slider"
                    :style="indicator"
                    aria-hidden="true"
                ></span>
                <div v-if="$slots.brand" class="rail-brand"><slot name="brand" /></div>
                <RailFlyout
                    v-for="item in items"
                    :key="item.id"
                    :menu="flyouts?.[item.id]"
                    @select="emit('subselect', item.id, $event)"
                >
                    <template #default="{ triggerAttrs, close, toggleMenu }">
                        <button
                            v-bind="triggerAttrs"
                            type="button"
                            class="rail-entry"
                            :aria-label="item.label"
                            v-tooltip:right="flyouts?.[item.id] ? undefined : item.label"
                            :aria-current="model === item.id ? currentKind : undefined"
                            @pointerenter="emit('prepare', item.id)"
                            @focus="emit('prepare', item.id)"
                            @click="flyouts?.[item.id]?.pinOnClick ? toggleMenu($event) : (close(), select(item.id))"
                        >
                            <component :is="item.icon" class="zj-icon" aria-hidden="true" />
                        </button>
                    </template>
                </RailFlyout>
            </div>
            <div v-if="primaryCaption" class="rail-caption">{{ primaryCaption }}</div>
        </div>
        <div class="rail-lower" v-if="showSettings || settingsCaption || $slots.settings">
            <div v-if="settingsCaption" class="rail-caption">{{ settingsCaption }}</div>
            <slot name="settings">
                <RailFlyout :menu="settingsFlyout" @select="emit('settings-subselect', $event)">
                    <template #default="{ triggerAttrs, close, toggleMenu }">
                        <button
                            v-bind="triggerAttrs"
                            type="button"
                            class="rail-settings"
                            :aria-label="settingsLabel"
                            v-tooltip:right="settingsFlyout ? undefined : settingsLabel"
                            :aria-current="settingsActive ? currentKind : undefined"
                            @click="settingsFlyout?.pinOnClick ? toggleMenu($event) : (close(), emit('settings'))"
                        >
                            <SettingsIcon class="zj-icon" />
                        </button>
                    </template>
                </RailFlyout>
            </slot>
        </div>
    </nav>
</template>

<style scoped>
.rail {
    --_rail-icon: var(--zj-rail-icon, #d0d0d4);
    --_rail-icon-active: var(--zj-rail-icon-active, #fafafa);
    display: flex;
    flex-direction: column;
    height: 100%;
    gap: 5.5px;
}
.rail-upper,
.rail-lower {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    padding: 7.5px;
    border-radius: var(--zj-radius-shell, 18px);
    background: var(--zj-surface);
    box-shadow:
        inset 0 1px 1px #ffffff3d,
        var(--zj-rail-shadow, 0 11px 20px #2727273e);
}
.rail-upper {
    flex: 1;
}
.rail-upper.has-caption {
    flex: 3.12;
}
.rail-lower {
    flex: 1;
    padding-bottom: 10px;
}
.rail-nav,
.rail-settings {
    border: 1px solid transparent;
    border-top-color: #ffffff27;
    border-right-color: #ffffff17;
    border-radius: 11px;
    color: var(--_rail-icon);
    background: var(
        --zj-rail-dark,
        radial-gradient(85% 42% at 57% 8%, #363638 0%, #2f2f31 39%, #242426 87%) padding-box,
        linear-gradient(155deg, #373739 6%, #262628 38%, #232325 84%) border-box
    );
    box-shadow:
        inset 0 1px 1px #ffffff13,
        inset 1px 0 2px #11111328,
        inset -1px 0 1px #ffffff10,
        inset 0 -1px 2px #1111138c,
        -3px 5px 8px #11111344,
        0 11px 17px #1717192c;
}
.rail-nav {
    position: relative;
    isolation: isolate;
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    gap: 7.5px;
    padding: 4.75px 3px 10px;
}
.has-caption .rail-nav {
    flex: 3;
}
.rail-brand {
    display: grid;
    width: 25px;
    height: 43px;
    place-items: start center;
    padding-top: 7px;
    margin-bottom: 5px;
    position: relative;
}
.rail-brand::after {
    content: '';
    position: absolute;
    bottom: 0;
    width: 20px;
    height: 1px;
    background: #8585844b;
    box-shadow: 0 1px #0005;
}
.rail-entry {
    position: relative;
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    border: 0;
    border-radius: 6px;
    padding: 0;
    color: inherit;
    background: transparent;
    transition:
        background-color var(--zj-motion-fast, 140ms) ease-out,
        color var(--zj-motion-fast, 140ms) ease-out;
}
.rail-entry > .zj-icon,
.rail-settings > .zj-icon {
    width: 18px;
    height: 18px;
    --zj-icon-stroke-width: 1.65;
    --zj-icon-accent: var(--zj-rail-icon-outline);
}
:is(.rail-entry, .rail-settings)[aria-current] > .zj-icon {
    --zj-icon-accent: var(--zj-rail-current-icon-outline);
}
:is(.rail-entry, .rail-settings):is(:hover, :focus-visible, [aria-current]) {
    color: var(--_rail-icon-active);
}
:is(.rail-entry, .rail-settings)[aria-current] {
    color: var(--zj-rail-current-ink, var(--_rail-icon-active));
}
:is(.rail-entry, .rail-settings):focus-visible {
    z-index: 1;
    outline-color: var(--_rail-icon-active);
}
.rail-entry:hover:not([aria-current]) {
    background-color: #ffffff15;
}
.rail-slider,
.rail-nav:not(.has-indicator) > .rail-entry[aria-current],
.rail-settings[aria-current] {
    background: var(--zj-rail-selected, linear-gradient(180deg, #606060 0%, #525253 45%, #424244 100%));
    /* A soft reflection on the upper edge, not a border around the key. */
    box-shadow:
        inset 0 1px 1px #ffffff22,
        inset -1px 1px 1px #ffffff0d,
        0 1px 1px #10101226;
}
.rail-slider {
    border-radius: 6px;
}
.rail-caption {
    display: grid;
    flex: 1;
    min-height: 100px;
    place-items: center;
    writing-mode: vertical-rl;
    rotate: 180deg;
    color: var(--zj-rail-caption, #6d6d6d);
    text-shadow: -1px 0 #ffffff40;
    font-size: 8px;
    letter-spacing: 1px;
    position: relative;
}
.rail-caption::after {
    content: '';
    position: absolute;
    top: 14%;
    width: 25px;
    height: 1px;
    background: #60606040;
    box-shadow: 0 -1px #ffffff38;
}
.has-caption .rail-caption::after {
    top: auto;
    bottom: 14%;
}
.rail-settings {
    display: grid;
    place-items: center;
    height: 43px;
    margin-top: 3px;
    padding: 0;
}
.rail-settings:hover:not([aria-current]) {
    background: var(--zj-rail-hover, #3e3e40);
}
@media (forced-colors: active) {
    .rail-slider {
        visibility: hidden;
    }
    :is(.rail-entry, .rail-settings)[aria-current] {
        border: 1px solid Highlight;
    }
}
</style>
