<script setup lang="ts">
import { useId } from 'vue'
import { ChevronDownIcon } from './icons'
import type { SelectOption } from './types'

defineOptions({ inheritAttrs: false })
defineProps<{
    label: string
    options: readonly SelectOption[]
    placeholder?: string
    description?: string
    disabled?: boolean
    truncate?: boolean
}>()
const model = defineModel<string>({ required: true })
const fieldId = useId()
</script>

<template>
    <div class="zj-field">
        <label class="zj-field-label" :for="String($attrs.id ?? fieldId)">{{ label }}</label>
        <div class="select-control">
            <select
                v-bind="$attrs"
                :id="String($attrs.id ?? fieldId)"
                v-model="model"
                class="zj-field-control"
                :class="{ 'select-truncate': truncate }"
                :disabled="disabled"
                :multiple="false"
                :size="undefined"
                :aria-describedby="
                    [description ? fieldId + '-description' : undefined, $attrs['aria-describedby']]
                        .filter(Boolean)
                        .join(' ') || undefined
                "
            >
                <button v-if="truncate" class="select-value-button" type="button" tabindex="-1">
                    <component :is="'selectedcontent'" class="select-value" />
                </button>
                <option v-if="placeholder" class="select-placeholder" value="" :selected="model === ''" disabled>
                    {{ placeholder }}
                </option>
                <option
                    v-for="option in options"
                    :key="option.value"
                    :value="option.value"
                    :selected="model === option.value"
                    :disabled="option.disabled"
                >
                    {{ option.label }}
                </option>
            </select>
            <ChevronDownIcon class="select-arrow" />
        </div>
        <span v-if="description" :id="fieldId + '-description'" class="zj-field-message">{{ description }}</span>
    </div>
</template>

<style scoped>
.select-control {
    display: grid;
    position: relative;
    min-inline-size: 0;
}
.select-control select.zj-field-control {
    appearance: none;
    min-block-size: 35px;
    padding: 1px 26px 0;
    text-align: center;
    text-align-last: center;
    line-height: 1.35;
    cursor: pointer;
}
.select-control select:has(.select-placeholder:checked) {
    color: var(--zj-muted, #626463);
}
.select-control select:disabled {
    cursor: not-allowed;
}
.select-control select.select-truncate {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
}
.select-value-button {
    display: none;
}
.select-arrow {
    position: absolute;
    inset-inline-end: 10px;
    inset-block-start: 50%;
    translate: 0 -50%;
    inline-size: 14px;
    block-size: 14px;
    --zj-icon-detail: currentColor;
    --zj-icon-stroke-width: 2.1;
    pointer-events: none;
    transition: rotate var(--zj-motion-fast, 140ms) var(--zj-motion-ease, ease-out);
}
/* Keep the platform picker on engines that do not support styling native select popups. */
@supports (appearance: base-select) and selector(::picker(select)) {
    .select-control select.zj-field-control,
    .select-control select::picker(select) {
        appearance: base-select;
    }
    .select-control select {
        display: flex;
        align-items: center;
        justify-content: center;
    }
    .select-value-button {
        display: block;
        inline-size: 100%;
        min-inline-size: 0;
        padding: 0;
        border: 0;
        background: transparent;
        color: inherit;
        font: inherit;
        text-align: center;
    }
    .select-value {
        display: block;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .select-truncate option {
        white-space: normal;
    }
    .select-control select::picker-icon {
        display: none;
    }
    .select-control select:open {
        background-color: var(--zj-search-focus, #e9f1ed56);
        box-shadow: none;
    }
    .select-control select:open + .select-arrow {
        rotate: 180deg;
    }
    .select-control select::picker(select) {
        max-block-size: min(15rem, 45dvh);
        overflow-y: auto;
        overscroll-behavior: contain;
        margin-block: 4px;
        padding: 4px;
        border: 0;
        border-radius: var(--zj-radius, 10px);
        background: var(--zj-select-menu, #b7b9b8);
        color: var(--zj-ink, #101011);
        box-shadow:
            inset 0 1px #ffffff3d,
            0 5px 14px #23252345;
        opacity: 0;
        scale: 0.98;
        transition:
            opacity var(--zj-motion-fast, 140ms) ease-out,
            scale var(--zj-motion-fast, 140ms) var(--zj-motion-ease, ease-out),
            display var(--zj-motion-fast, 140ms) allow-discrete,
            overlay var(--zj-motion-fast, 140ms) allow-discrete;
    }
    /* The picker has its own scroll container inside the browser's shadow tree. */
    @supports selector(select::picker(select)::-webkit-scrollbar) {
        .select-control select::picker(select)::-webkit-scrollbar {
            width: 6px;
            height: 6px;
        }
        .select-control select::picker(select)::-webkit-scrollbar-button {
            display: none;
            width: 0;
            height: 0;
        }
        .select-control select::picker(select)::-webkit-scrollbar-track,
        .select-control select::picker(select)::-webkit-scrollbar-corner {
            background: transparent;
        }
        .select-control select::picker(select)::-webkit-scrollbar-thumb {
            background: var(--zj-scrollbar-thumb, color-mix(in srgb, var(--zj-muted, #747c77) 50%, transparent));
            border-radius: 999px;
        }
        @media (forced-colors: active) {
            .select-control select::picker(select)::-webkit-scrollbar-thumb {
                background: ButtonText;
                forced-color-adjust: none;
            }
        }
    }
    @supports not selector(select::picker(select)::-webkit-scrollbar) {
        .select-control select::picker(select) {
            scrollbar-width: thin;
            scrollbar-color: var(--zj-scrollbar-thumb, color-mix(in srgb, var(--zj-muted, #747c77) 50%, transparent))
                transparent;
        }
    }
    .select-control select:open::picker(select) {
        opacity: 1;
        scale: 1;
    }
    @starting-style {
        .select-control select:open::picker(select) {
            opacity: 0;
            scale: 0.98;
        }
    }
    .select-control option {
        position: relative;
        display: flex;
        align-items: center;
        justify-content: center;
        text-align: center;
        min-block-size: 30px;
        line-height: 1.35;
        padding: 1px 21px 0;
        border-radius: 6px;
        font-size: var(--zj-text-control, 13px);
        overflow-wrap: anywhere;
    }
    .select-control option:checked:not(:disabled) {
        background: var(--zj-glow, #cad3ce);
    }
    .select-control option:not(:disabled):is(:hover, :focus-visible) {
        background: var(--zj-option-hover, #a9afac);
    }
    .select-control option:focus-visible {
        outline: 1px solid var(--zj-focus);
        outline-offset: -2px;
    }
    .select-control option:disabled {
        color: var(--zj-muted, #626463);
    }
    @supports selector(option::checkmark) {
        .select-control option::checkmark {
            display: none;
        }
        .select-control option::before {
            content: '';
            position: absolute;
            inset-inline-start: 7px;
            inset-block-start: 50%;
            translate: 0 -50%;
            inline-size: 10px;
            block-size: 10px;
            box-sizing: border-box;
            border: 1px solid currentColor;
            border-radius: 50%;
            color: var(--zj-control-on, #485d52);
            background: radial-gradient(circle, currentColor 0 1.5px, transparent 2px);
            visibility: hidden;
        }
        .select-control option:checked:not(:disabled)::before {
            visibility: visible;
        }
    }
    @media (forced-colors: active) {
        .select-control select::picker(select) {
            border: 1px solid ButtonText;
            scrollbar-color: auto;
        }
        .select-control option:focus-visible {
            outline: 2px solid Highlight;
            outline-offset: -2px;
        }
    }
}
</style>
