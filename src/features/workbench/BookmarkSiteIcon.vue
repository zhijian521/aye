<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'

import { ExploreIcon } from '../../ui/icons'

const props = defineProps<{ url: string; load: (host: string) => Promise<string | undefined> }>()
const element = useTemplateRef<HTMLElement>('element')
const src = ref<string>()
const host = computed(() => URL.parse(props.url)?.hostname)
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
onUnmounted(() => { observer?.disconnect(); version++ })
</script>

<template>
  <span ref="element" class="site-icon" aria-hidden="true">
    <img v-if="src" :src="src" alt="" draggable="false" @error="src = undefined">
    <ExploreIcon v-else class="zj-icon" />
  </span>
</template>

<style scoped>
.site-icon { display: grid; flex: none; place-items: center; inline-size: 24px; block-size: 24px; }
.site-icon :is(img, svg) { inline-size: 100%; block-size: 100%; object-fit: contain; }
.site-icon img { border-radius: 5px; }
</style>
