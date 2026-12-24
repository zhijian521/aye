<script setup lang="ts">
import { ref, watch } from 'vue'
import { t } from '../../../localization'
import { LibraryIcon } from '../../../ui/icons'

const props = defineProps<{ src?: string; name: string; preview?: boolean }>()
const failed = ref(false)
watch(
    () => props.src,
    () => {
        failed.value = false
    },
)
</script>

<template>
    <span class="resource-image" :class="{ 'is-preview': preview }">
        <img
            v-if="src && !failed"
            :src="src"
            :alt="preview ? name : ''"
            :loading="preview ? 'eager' : 'lazy'"
            decoding="async"
            @error="failed = true"
        />
        <template v-else>
            <LibraryIcon aria-hidden="true" />
            <span v-if="preview">{{ t('fantasy.resources.noImage') }}</span>
        </template>
    </span>
</template>

<style scoped>
.resource-image {
    display: grid;
    place-content: center;
    justify-items: center;
    block-size: 66px;
    overflow: hidden;
    border-radius: 6px;
    background: var(--zj-control-track);
    color: var(--zj-muted);
}
.resource-image img {
    inline-size: 52px;
    block-size: 52px;
    object-fit: contain;
}
.resource-image svg {
    inline-size: 19px;
    block-size: 19px;
}
.resource-image.is-preview {
    inline-size: 100%;
    block-size: 156px;
    gap: 8px;
    text-align: center;
}
.is-preview img {
    inline-size: 128px;
    block-size: 128px;
    image-rendering: pixelated;
}
.is-preview svg {
    inline-size: 26px;
    block-size: 26px;
}
</style>
