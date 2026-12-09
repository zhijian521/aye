<script setup lang="ts">
import { computed } from 'vue'
import { SegmentedControl, SurfacePanel, ZhijianIcons } from '../../ui'
import type { SegmentOption } from '../../ui'
import { readSearchEngine, setSearchEngine, type SearchEngine } from './search-preferences'

const engine = readSearchEngine()
const selected = computed({ get: () => engine.value, set: (value) => setSearchEngine(value as SearchEngine) })
const options: SegmentOption[] = [
  { value: 'google', label: 'Google' },
  { value: 'bing', label: 'Bing' },
  { value: 'duckduckgo', label: 'DuckDuckGo' },
]
</script>

<template>
  <SurfacePanel as="section" variant="raised" class="search-settings" aria-labelledby="search-settings-title">
    <header class="settings-heading">
      <span class="settings-mark"><ZhijianIcons.SearchIcon aria-hidden="true" /></span>
      <div><h2 id="search-settings-title">搜索引擎</h2><p>选择工作台搜索框使用的网页搜索服务。</p></div>
    </header>
    <SegmentedControl v-model="selected" label="默认搜索引擎" :options="options" />
  </SurfacePanel>
</template>

<style scoped>
.search-settings { display: grid; gap: 16px; }
.settings-heading { display: flex; align-items: center; gap: 11px; min-width: 0; }
.settings-mark { display: grid; flex: none; place-items: center; width: 38px; height: 38px; border-radius: 10px; background: var(--zj-search-inset, #191a1a0d); box-shadow: inset 0 1px 2px #20252126, inset 0 -1px #ffffff24; }
.settings-mark svg { width: 21px; height: 21px; }
.settings-heading h2 { margin: 0 0 3px; font-size: 15px; font-weight: 400; }
.settings-heading p { margin: 0; color: var(--zj-muted); font-size: 12px; }
.search-settings :deep(.segmented-control) { justify-self: start; max-width: 100%; }
@media (max-width: 480px) { .settings-heading { align-items: flex-start; } }
</style>
