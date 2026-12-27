<script setup lang="ts">
import FieldFrame from './FieldFrame.vue'

defineOptions({ inheritAttrs: false })
defineProps<{
    label: string
    type?: 'text' | 'email' | 'password' | 'url' | 'tel'
    presentation?: 'large'
    size?: 'lg' | number | `${number}`
    disabled?: boolean
    description?: string
    error?: string
}>()
const model = defineModel<string>({ required: true })
</script>

<template>
    <FieldFrame
        :label="label"
        :description="description"
        :error="error"
        :presentation="presentation"
        :size="size === 'lg' ? size : undefined"
        :attrs="$attrs"
        v-slot="{ control }"
    >
        <input
            v-bind="control"
            :size="size === 'lg' ? undefined : size"
            :disabled="disabled"
            v-model="model"
            class="zj-field-control"
            :type="type ?? 'text'"
        />
    </FieldFrame>
</template>
