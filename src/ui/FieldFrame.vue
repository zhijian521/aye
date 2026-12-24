<script setup lang="ts">
import { useId } from 'vue'

const props = defineProps<{
    label: string
    description?: string
    error?: string
    presentation?: 'large'
    attrs: Record<string, unknown>
}>()
const id = useId()
function controlAttrs() {
    return {
        ...props.attrs,
        ...(props.error ? { 'aria-invalid': true } : {}),
        id: String(props.attrs.id ?? `${id}-control`),
        'aria-describedby':
            [props.error || props.description ? id : undefined, props.attrs['aria-describedby']]
                .filter(Boolean)
                .join(' ') || undefined,
    }
}
</script>

<template>
    <div class="zj-field" :class="{ 'zj-field--large': presentation === 'large' }">
        <label class="zj-field-label" :for="String(attrs.id ?? `${id}-control`)">{{ label }}</label>
        <slot :control="controlAttrs()" />
        <span v-if="error || description" :id="id" class="zj-field-message" :class="{ 'is-error': error }">{{
            error || description
        }}</span>
    </div>
</template>
