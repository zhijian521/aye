<script setup lang="ts">
import { ref, watch } from 'vue'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ src?: string; fallback: string; alt?: string }>()
const failed = ref(false)
watch(
    () => props.src,
    () => {
        failed.value = false
    },
)
</script>

<template>
    <img v-if="src && !failed" v-bind="$attrs" :src="src" :alt="alt ?? ''" loading="lazy" @error="failed = true" />
    <span v-else :aria-hidden="alt ? undefined : true">{{ fallback }}</span>
</template>
