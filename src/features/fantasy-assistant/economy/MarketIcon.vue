<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { PackageIcon } from '../../../ui/icons'
import { quickItemImage } from '../quick-catalog'
import { marketIcon } from './market-icons'

const props = defineProps<{ name: string; iconId?: string }>()
const icon = computed(() => marketIcon(props.name, props.iconId))
const failed = ref(false)
const fallback = quickItemImage('其他物品')
const image = computed(() => icon.value?.image ?? fallback)
watch(image, () => {
    failed.value = false
})
</script>

<template>
    <span class="market-art" aria-hidden="true">
        <img v-if="!failed && image" :src="image" alt="" draggable="false" loading="lazy" @error="failed = true" />
        <PackageIcon v-else class="zj-icon" />
    </span>
</template>

<style scoped>
.market-art {
    display: inline-grid;
    place-items: center;
    flex: none;
    inline-size: var(--art-size, 40px);
    aspect-ratio: 1;
}
.market-art img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    border-radius: 18%;
}
</style>
