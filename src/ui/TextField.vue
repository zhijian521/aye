<script setup lang="ts">
import { useId } from 'vue'

defineOptions({ inheritAttrs: false })
withDefaults(defineProps<{
  label: string
  type?: 'text' | 'email' | 'password' | 'url' | 'tel'
  description?: string
  error?: string
  disabled?: boolean
}>(), { type: 'text' })
const model = defineModel<string>({ required: true })
const messageId = useId()
</script>

<template>
  <div class="zj-field">
    <label class="zj-field-label" :for="String($attrs.id ?? messageId + '-input')">{{ label }}</label>
    <input v-bind="error ? { ...$attrs, 'aria-invalid': true } : $attrs" :id="String($attrs.id ?? messageId + '-input')" v-model="model" class="zj-field-control"
      :type="type" :disabled="disabled"
      :aria-describedby="[error || description ? messageId : undefined, $attrs['aria-describedby']].filter(Boolean).join(' ') || undefined" />
    <span v-if="error || description" :id="messageId" class="zj-field-message" :class="{ 'is-error': error }">{{ error || description }}</span>
  </div>
</template>
