<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'

import type { ModelSettings, Service } from '../../contracts/agent-provider'
import { t } from '../../localization'
import { Button, IconButton, ZhijianIcons } from '../../ui'
import { efforts, modelSettings } from './provider-settings'

const props = defineProps<{
    service?: Service
    model?: string
    effort?: ModelSettings['effort']
    disabled?: boolean
}>()
const emit = defineEmits<{ model: [model: string]; effort: [effort: ModelSettings['effort']] }>()
const id = useId()
const panel = useTemplateRef<HTMLElement>('panel')
const trigger = useTemplateRef<InstanceType<typeof Button>>('trigger')
const slider = useTemplateRef<HTMLInputElement>('slider')
const modelButton = useTemplateRef<InstanceType<typeof Button>>('modelButton')
const opened = ref(false)
const listing = ref(false)
const models = computed(() => [
    ...new Set(
        [props.service?.model, ...(props.service?.models ?? []), props.model].filter((id): id is string => !!id),
    ),
])
const level = computed(() => props.effort ?? 'auto')
const index = computed(() => efforts.indexOf(level.value))
const strength = computed(() => t(`agent.effort.${level.value}`))
const label = computed(() =>
    [
        t('agent.controls.model', { model: props.model || t('agent.modelId') }),
        t('agent.controls.effort', { effort: strength.value }),
    ].join(' · '),
)

watch(
    () => [props.service, props.disabled, props.model],
    () => panel.value?.hidePopover(),
)
function toggle(event: ToggleEvent) {
    opened.value = event.newState === 'open'
    listing.value = false
    if (!opened.value || !trigger.value || !panel.value) return
    const anchor = trigger.value.$el.getBoundingClientRect()
    panel.value.style.right = Math.max(8, innerWidth - anchor.right) + 'px'
    panel.value.style.bottom = Math.max(8, innerHeight - anchor.top + 8) + 'px'
    slider.value?.focus({ preventScroll: true })
}

async function switchList(value: boolean) {
    listing.value = value
    await nextTick()
    if (!value) modelButton.value?.$el.focus()
    else {
        const checked = panel.value?.querySelector<HTMLElement>('[aria-checked=true]')
        checked?.focus({ preventScroll: true })
        checked?.scrollIntoView({ block: 'nearest' })
    }
}

function choose(model: string) {
    panel.value?.hidePopover()
    emit('model', model)
    trigger.value?.$el.focus({ preventScroll: true })
}

function keydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
        event.preventDefault()
        if (listing.value) void switchList(false)
        else panel.value?.hidePopover()
        return
    }
    if (!listing.value || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const items = panel.value?.querySelectorAll<HTMLElement>('[role=menuitemradio]')
    if (!items?.length) return
    event.preventDefault()
    const current = Array.from(items).indexOf(event.target as HTMLElement)
    const next =
        event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : (current + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length
    items[next]?.focus()
}

function leave(event: FocusEvent) {
    if (
        event.relatedTarget instanceof Node &&
        event.relatedTarget !== trigger.value?.$el &&
        !panel.value?.contains(event.relatedTarget)
    )
        panel.value?.hidePopover()
}

function setLevel(event: Event) {
    const effort = efforts[(event.target as HTMLInputElement).valueAsNumber]
    emit('effort', effort === 'auto' ? undefined : effort)
}

function reset() {
    if (props.service && props.model) emit('effort', modelSettings(props.service, props.model).effort)
    slider.value?.focus()
}
</script>

<template>
    <Button
        ref="trigger"
        variant="ghost"
        size="sm"
        class="choice"
        :disabled="disabled || !service"
        aria-haspopup="dialog"
        :popovertarget="id"
        :aria-expanded="opened"
        :aria-label="label"
        :title="label"
    >
        <span class="name">{{ model || t('agent.modelId') }}</span>
        <span class="effort">{{ strength }}</span>
        <ZhijianIcons.ChevronDownIcon class="zj-icon" aria-hidden="true" />
    </Button>
    <div
        :id="id"
        ref="panel"
        class="choice-panel"
        popover="auto"
        role="dialog"
        :aria-label="label"
        @toggle="toggle"
        @keydown="keydown"
        @focusout="leave"
    >
        <template v-if="!listing">
            <div class="level">{{ strength }}</div>
            <IconButton
                class="reset"
                size="sm"
                :label="t('agent.controls.resetEffort')"
                :title="t('agent.controls.resetEffort')"
                :icon="ZhijianIcons.ResetIcon"
                @click="reset"
            />
            <Button
                ref="modelButton"
                variant="ghost"
                size="sm"
                class="model"
                :title="model"
                :aria-label="t('agent.controls.model', { model: model || t('agent.modelId') })"
                @click="switchList(true)"
            >
                <span class="name">{{ model }}</span><ZhijianIcons.ChevronRightIcon
                    class="zj-icon"
                    aria-hidden="true"
                />
            </Button>
            <div class="scale" :style="{ '--progress-ratio': index / (efforts.length - 1) }">
                <div class="ticks" aria-hidden="true">
                    <i v-for="(value, position) in efforts" :key="value" :class="{ filled: position < index }"></i>
                </div>
                <input
                    ref="slider"
                    type="range"
                    min="0"
                    :max="efforts.length - 1"
                    step="1"
                    :value="index"
                    :aria-label="t('agent.effort')"
                    :aria-valuetext="strength"
                    :title="t(`agent.controls.${level}`)"
                    @input="setLevel"
                />
            </div>
        </template>
        <template v-else>
            <Button size="sm" variant="ghost" class="back" @click="switchList(false)">
                <ZhijianIcons.ChevronLeftIcon class="zj-icon" aria-hidden="true" />{{ t('agent.modelId') }}
            </Button>
            <div class="models" role="menu" :aria-label="t('agent.modelId')">
                <Button
                    v-for="item in models"
                    :key="item"
                    variant="ghost"
                    role="menuitemradio"
                    :aria-checked="item === model"
                    :title="item"
                    size="sm"
                    @click="choose(item)"
                >
                    <span class="name">{{ item }}</span>
                    <ZhijianIcons.CheckIcon v-if="item === model" class="zj-icon" aria-hidden="true" />
                </Button>
            </div>
        </template>
    </div>
</template>

<style scoped>
.choice {
    min-inline-size: 0;
    max-inline-size: min(68cqi, 24rem);
    border-radius: 99px;
    padding-inline: 9px;
    font-size: var(--zj-text-control);
}
.name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.effort,
.zj-icon {
    flex: none;
    color: var(--zj-muted);
}
.effort {
    padding-inline-start: 7px;
    border-inline-start: 1px solid var(--zj-border);
    font-size: var(--zj-text-caption);
}
.zj-icon {
    inline-size: 13px;
    block-size: 13px;
}
.choice[aria-expanded='true'],
.models [aria-checked='true'] {
    background: var(--zj-control-track);
}
.choice-panel {
    position: fixed;
    inset: auto;
    margin: 0;
    box-sizing: border-box;
    inline-size: min(16rem, calc(100vw - 16px));
    padding: 12px;
    border: 1px solid var(--zj-border);
    border-radius: calc(var(--zj-radius) + 7px);
    background: var(--zj-select-menu, var(--zj-surface));
    color: var(--zj-ink);
    box-shadow: var(--zj-compact-shadow);
    text-align: center;
}
.choice-panel .reset.icon-button {
    position: absolute;
    inset-block-start: 7px;
    inset-inline-end: 7px;
    color: var(--zj-muted);
}
.level {
    color: var(--zj-ink);
    font-size: var(--zj-text-body);
    line-height: 1.4;
    padding-inline: 24px;
}
.model {
    color: var(--zj-muted);
    gap: 2px;
}
.scale {
    position: relative;
    block-size: 28px;
    margin-block-start: 8px;
    border-radius: 99px;
    background: var(--zj-control-track);
}
.scale::before {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background: var(--zj-control-on);
    clip-path: inset(0 calc((100% - 26px) * (1 - var(--progress-ratio, 0))) 0 0 round 99px);
}
.ticks {
    position: absolute;
    inset: 0 12px;
    display: flex;
    align-items: center;
    justify-content: space-between;
}
.ticks i {
    inline-size: 4px;
    block-size: 4px;
    border-radius: 50%;
    background: var(--zj-muted);
    opacity: 0.55;
}
.ticks .filled {
    background: var(--zj-button-primary-ink);
}
input {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    background: transparent;
    margin: 0;
    cursor: pointer;
    border-radius: inherit;
}
@media (forced-colors: none) {
    input {
        appearance: none;
    }
    input::-webkit-slider-thumb {
        appearance: none;
        inline-size: 26px;
        block-size: 26px;
        border-radius: 50%;
        background: var(--zj-button-primary-ink);
        border: 2px solid var(--zj-control-on);
        box-shadow:
            inset 0 0 0 1px var(--zj-border),
            var(--zj-compact-shadow);
    }
}
.back {
    display: flex;
    color: var(--zj-muted);
}
.models {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 2px;
    max-block-size: min(34dvh, 15rem);
    overflow-y: auto;
    overscroll-behavior: contain;
}
.models .zj-button {
    justify-content: space-between;
    padding-block: 7px;
}
</style>
