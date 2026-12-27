<script setup lang="ts">
import { CalendarIcon, RecentIcon } from './icons'
import { nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import FieldFrame from './FieldFrame.vue'
import DateTimePicker from './DateTimePicker.vue'
import type { DatePickerLabels } from './date-time-field-types'

defineOptions({ inheritAttrs: false })
const props = withDefaults(
    defineProps<{
        label: string
        type?: 'date' | 'month' | 'time'
        presentation?: 'large'
        size?: 'lg'
        disabled?: boolean
        readonly?: boolean
        description?: string
        error?: string
        pickerLabel?: string
        pickerLocale?: string
        pickerLabels?: DatePickerLabels
    }>(),
    { type: 'date' },
)
const model = defineModel<string>({ required: true })
const id = useId()
const input = useTemplateRef<HTMLInputElement>('input')
const trigger = useTemplateRef<HTMLButtonElement>('trigger')
const popup = useTemplateRef<HTMLElement>('popup')
const open = ref(false)

function position() {
    const panel = popup.value
    const anchor = input.value?.getBoundingClientRect()
    if (!panel || !anchor) return
    const { clientWidth, clientHeight } = document.documentElement
    const top =
        anchor.bottom + 5 + panel.offsetHeight <= clientHeight - 8
            ? anchor.bottom + 5
            : anchor.top - panel.offsetHeight - 5
    panel.style.left = `${Math.max(8, Math.min(anchor.left, clientWidth - panel.offsetWidth - 8))}px`
    panel.style.top = `${Math.max(8, Math.min(top, clientHeight - panel.offsetHeight - 8))}px`
}
function close() {
    popup.value?.hidePopover()
    trigger.value?.focus({ preventScroll: true })
}
function toggle() {
    if (!input.value || input.value.matches(':disabled, [readonly]')) return
    if (popup.value?.showPopover) trigger.value?.click()
    else input.value.showPicker?.()
}
async function focusPicker(event: ToggleEvent) {
    if (event.newState !== 'open') return
    await nextTick()
    if (!popup.value?.matches(':popover-open')) return
    position()
    const panel = popup.value
    const first =
        panel?.querySelector<HTMLElement>('[data-initial]:not(:disabled)') ??
        panel?.querySelector<HTMLElement>('button:not(:disabled), select')
    first?.focus({ preventScroll: true })
}
watch(open, (shown, _, cleanup) => {
    if (!shown || !popup.value) return
    function dismissOutside(event: FocusEvent) {
        if (event.target instanceof Node && !popup.value?.contains(event.target) && event.target !== trigger.value)
            popup.value?.hidePopover()
    }
    document.addEventListener('focusin', dismissOutside)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    const observer = new ResizeObserver(position)
    observer.observe(popup.value)
    cleanup(() => {
        document.removeEventListener('focusin', dismissOutside)
        observer.disconnect()
        window.removeEventListener('resize', position)
        window.removeEventListener('scroll', position, true)
    })
})
watch(
    () => [props.type, props.disabled, props.readonly],
    () => {
        if (open.value) popup.value?.hidePopover()
    },
)
function choose(value: string) {
    const field = input.value
    if (!field || field.matches(':disabled, [readonly]')) return
    field.value = value
    field.dispatchEvent(new Event('input', { bubbles: true }))
    field.dispatchEvent(new Event('change', { bubbles: true }))
    close()
}
</script>

<template>
    <FieldFrame
        class="date-field"
        :label="label"
        :description="description"
        :error="error"
        :presentation="presentation"
        :size="size"
        :attrs="$attrs"
        v-slot="{ control }"
    >
        <div class="date-control">
            <input
                ref="input"
                v-bind="control"
                :disabled="disabled"
                :readonly="readonly"
                v-model="model"
                class="zj-field-control"
                :type="type"
                @keydown.alt.down.prevent="toggle"
            />
            <button
                ref="trigger"
                class="picker-trigger"
                type="button"
                :disabled="disabled || readonly"
                :aria-label="pickerLabel ?? `选择${label}`"
                aria-haspopup="dialog"
                :aria-expanded="open"
                :aria-controls="id"
                :popovertarget="id"
            >
                <component :is="type === 'time' ? RecentIcon : CalendarIcon" class="zj-icon" aria-hidden="true" />
            </button>
            <div
                ref="popup"
                :id="id"
                popover="auto"
                class="date-popup"
                role="dialog"
                :aria-label="pickerLabel ?? `选择${label}`"
                @beforetoggle="open = $event.newState === 'open'"
                @toggle="focusPicker"
                @keydown.esc.prevent.stop="close"
            >
                <DateTimePicker
                    v-if="open && input"
                    :field="input"
                    :type="type"
                    :value="model"
                    :locale="pickerLocale"
                    :labels="pickerLabels"
                    :min="String($attrs.min ?? '')"
                    :max="String($attrs.max ?? '')"
                    :step="String($attrs.step ?? '')"
                    @choose="choose"
                    @cancel="close"
                />
            </div>
        </div>
    </FieldFrame>
</template>

<style scoped>
.date-field {
    align-content: start;
}
.date-control {
    position: relative;
    display: grid;
    min-inline-size: 0;
}
.picker-trigger {
    position: absolute;
    inset-block: 3px;
    inset-inline-end: 3px;
    inline-size: 30px;
    display: grid;
    place-items: center;
    border: 0;
    border-radius: 6px;
    color: inherit;
    background: transparent;
}
.picker-trigger:hover:not(:disabled) {
    background: var(--zj-control-track, #343a3715);
}
.picker-trigger:focus-visible {
    outline: 2px solid var(--zj-focus);
}
.date-control input {
    padding-inline-end: 38px;
}
.date-field.zj-field--large input {
    padding-inline: min(36px, 17%);
}
.date-field.zj-field--large input::-webkit-datetime-edit {
    display: block;
    text-align: center;
}
.date-control input::-webkit-calendar-picker-indicator {
    display: none;
}
.date-popup {
    position: fixed;
    inset: auto;
    margin: 0;
    inline-size: min(264px, calc(100vw - 16px));
    max-block-size: calc(100dvh - 16px);
    box-sizing: border-box;
    overflow: auto;
    padding: 12px;
    border: 1px solid var(--zj-border, #24262522);
    border-radius: 12px;
    color: var(--zj-ink, #101011);
    background: var(--zj-select-menu, #b7b9b8);
    box-shadow:
        inset 0 1px #ffffff50,
        0 6px 18px #24262532;
}
@supports not selector(:popover-open) {
    .picker-trigger,
    .date-popup {
        display: none;
    }
    .date-control input::-webkit-calendar-picker-indicator {
        display: block;
    }
}
</style>
