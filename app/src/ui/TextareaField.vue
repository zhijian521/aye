<script setup lang="ts">
import FieldFrame from './FieldFrame.vue'

defineOptions({ inheritAttrs: false })
defineProps<{ label: string; rows?: number; disabled?: boolean; description?: string; error?: string }>()
const model = defineModel<string>({ required: true })
</script>

<template>
    <FieldFrame :label="label" :description="description" :error="error" :attrs="{ ...$attrs }" v-slot="{ control }">
        <textarea v-bind="control" :disabled="disabled" v-model="model" class="zj-field-control" :rows="rows ?? 3" />
    </FieldFrame>
</template>

<style scoped>
textarea {
    resize: vertical;
}
</style>
