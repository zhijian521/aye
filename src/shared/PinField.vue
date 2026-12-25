<script setup lang="ts">
import { onMounted, ref, useTemplateRef } from 'vue'

const pin = defineModel<string>({ required: true })
const props = defineProps<{ label: string; disabled: boolean; autofocus?: boolean }>()
const field = useTemplateRef('field')
defineExpose({ focus: () => field.value?.focus() })
const cursor = ref(0)
const end = ref(0)

function select() {
    cursor.value = field.value?.selectionStart ?? 0
    end.value = field.value?.selectionEnd ?? cursor.value
}
function update() {
    const input = field.value!
    const value = input.value.replace(/[^0-9]/g, '').slice(0, 6)
    if (value !== input.value) input.value = value
    pin.value = value
    select()
}
function paste(event: ClipboardEvent) {
    const input = field.value!
    const value = event.clipboardData?.getData('text').replace(/[^0-9]/g, '') ?? ''
    if (!value) return
    if (value.length >= 6) input.value = value.slice(0, 6)
    else input.setRangeText(value, input.selectionStart ?? 0, input.selectionEnd ?? 0, 'end')
    update()
}
function place(event: MouseEvent) {
    const input = field.value!
    const bounds = input.getBoundingClientRect()
    const index = Math.floor((6 * (event.clientX - bounds.left)) / bounds.width)
    input.setSelectionRange(index, index + 1)
    select()
}
onMounted(() => {
    if (props.autofocus) field.value?.focus()
})
</script>

<template>
    <label class="pin-field">
        <span>{{ label }}</span>
        <span class="cells">
            <input
                ref="field"
                type="password"
                inputmode="numeric"
                autocomplete="new-password"
                maxlength="6"
                :value="pin"
                :disabled="disabled"
                required
                :aria-label="label"
                @input="update"
                @paste.prevent="paste"
                @click="place"
                @focus="select"
                @keyup="select"
                @select="select"
                @selectionchange="select"
            />
            <span
                v-for="n in 6"
                :key="n"
                aria-hidden="true"
                class="cell"
                :class="{ filled: pin.length >= n, active: n > Math.min(cursor, 5) && n <= Math.max(end, cursor + 1) }"
            />
        </span>
    </label>
</template>

<style scoped>
.pin-field {
    display: grid;
    gap: 7px;
    min-width: 0;
}
.cells {
    position: relative;
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 8px;
}
input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    cursor: text;
}
input:disabled ~ .cell {
    opacity: 0.55;
}
.cell {
    display: grid;
    place-items: center;
    border-radius: 9px;
    border: 1px solid var(--zj-border);
    height: 42px;
    background: var(--zj-search-inset);
    box-shadow: var(--zj-field-shadow);
}
.filled::after {
    content: '';
    width: 9px;
    height: 9px;
    background: currentColor;
    border-radius: 50%;
}
input:focus ~ .active {
    border-color: var(--zj-focus);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--zj-focus) 14%, transparent);
}
input:focus ~ .active:not(.filled)::after {
    content: '';
    width: 1px;
    height: 18px;
    background: var(--zj-focus);
}
</style>
