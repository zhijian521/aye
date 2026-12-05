<script setup lang="ts">
import { ChevronRight } from '@lucide/vue'
import type { Component } from 'vue'
import { Button, PageHeading } from '../../../ui'

defineProps<{ groups: readonly { label: string; items: readonly { id: string; label: string; icon?: Component }[] }[] }>()
const emit = defineEmits<{ select: [id: string] }>()
</script>

<template>
  <div class="workbench-view tool-directory">
    <PageHeading title="工具" description="日常工具 · 游戏资料" />
    <div class="directory-groups">
      <section v-for="group in groups" :key="group.label" class="directory-group" :aria-label="group.label">
        <h2>{{ group.label }}</h2>
        <div class="directory-items">
          <Button v-for="item in group.items" :key="item.id" class="directory-tile" @click="emit('select', item.id)">
            <span class="directory-symbol" aria-hidden="true"><component :is="item.icon" class="zj-icon" /></span>
            <span>{{ item.label }}</span>
            <ChevronRight class="zj-icon directory-arrow" aria-hidden="true" />
          </Button>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.tool-directory, .directory-groups, .directory-items { display: grid; gap: 8px; }
.tool-directory, .directory-groups { gap: 16px; }
.directory-groups { grid-template-columns: repeat(auto-fit, minmax(min(100%, 360px), 1fr)); }
.directory-group { container-type: inline-size; }
.directory-group h2 { margin: 0 0 8px; font-size: 14px; }
.directory-tile { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 9px; min-block-size: 48px; text-align: start; }
.directory-symbol { display: grid; place-items: center; inline-size: 30px; block-size: 30px; border-radius: var(--mh-tool-radius, var(--zj-radius)); background: var(--mh-tool-highlight, color-mix(in srgb, var(--zj-accent) 45%, transparent)); }
.directory-arrow { color: var(--zj-muted); }
@container (min-width: 420px) { .directory-items { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
