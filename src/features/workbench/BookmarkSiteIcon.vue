<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'

const props = defineProps<{ url: string; title: string; load: (host: string) => Promise<string | undefined> }>()
const element = useTemplateRef<HTMLElement>('element')
const src = ref<string>()
const host = computed(() => URL.parse(props.url)?.hostname)
const initial = computed(() => Array.from(props.title.trim() || host.value || '')[0]?.toUpperCase())
let observer: IntersectionObserver | undefined
let active = false
let version = 0

async function loadIcon() {
    if (!active) return
    const request = ++version
    src.value = undefined
    const icon = host.value ? await props.load(host.value).catch(() => undefined) : undefined
    if (request === version) src.value = icon
}
watch([host, () => props.load], loadIcon)
onMounted(() => {
    if (!element.value) return
    observer = new IntersectionObserver(([entry]) => {
        if (!entry.isIntersecting) return
        active = true
        observer?.disconnect()
        void loadIcon()
    })
    observer.observe(element.value)
})
onUnmounted(() => {
    observer?.disconnect()
    version++
})
</script>

<template>
    <span ref="element" class="site-icon" aria-hidden="true">
        <img v-if="src" :src="src" alt="" draggable="false" @error="src = undefined" />
        <span v-else class="initial" :data-initial="initial" />
    </span>
</template>

<style scoped>
.site-icon {
    display: grid;
    flex: none;
    place-items: center;
    inline-size: 24px;
    block-size: 24px;
}
.site-icon img {
    inline-size: 100%;
    block-size: 100%;
    object-fit: contain;
    border-radius: 5px;
}
.initial::before {
    content: attr(data-initial);
    color: var(--zj-display-ink);
    font-size: var(--zj-text-heading);
}
</style>
