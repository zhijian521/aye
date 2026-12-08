<script setup lang="ts">
import { computed } from 'vue'

import { Checkbox, SelectField, SidebarToggle, SurfacePanel, ZhijianIcons } from '../../ui'
import * as lucideIcons from './used-lucide-icons'

const props = defineProps<{ twoTone: boolean }>()
const icons = computed(() => Object.entries(props.twoTone ? ZhijianIcons : lucideIcons)
  .sort(([left], [right]) => left.localeCompare(right, 'en')))
</script>

<template>
  <ul class="icon-grid" :class="{ 'is-two-tone': twoTone }" :aria-label="twoTone ? '双灰阶图标列表' : '普通图标列表'">
    <li v-for="[name, icon] in icons" :key="name">
      <div v-if="name === 'SidebarToggleIcon' || name === 'ChevronRight'" class="icon-pair" aria-hidden="true">
        <component :is="icon" class="zj-icon" />
        <component :is="icon" class="zj-icon" :class="twoTone ? 'mirrored' : 'turned'" />
      </div>
      <component v-else :is="icon" class="zj-icon" aria-hidden="true" />
      <code>{{ name }}</code>
    </li>
    <template v-if="twoTone">
      <li>
        <div class="icon-pair" inert aria-hidden="true">
          <SidebarToggle :expanded="true" />
          <SidebarToggle :expanded="false" />
        </div>
        <span class="icon-label">侧栏开关</span>
        <code>SidebarToggle</code>
      </li>
      <li>
        <SurfacePanel class="corners-preview" corners="all" aria-hidden="true" />
        <span class="icon-label">面板角标</span>
        <code>SurfacePanel</code>
      </li>
    </template>
    <template v-else>
      <li>
        <div inert aria-hidden="true"><Checkbox label="" size="sm" :model-value="true" /></div>
        <span class="icon-label">复选框勾线</span>
        <code>Checkbox</code>
      </li>
      <li>
        <div inert aria-hidden="true">
          <SelectField class="select-preview" label="" model-value="option" :options="[{ value: 'option', label: '选项' }]" />
        </div>
        <span class="icon-label">下拉选择箭头</span>
        <code>SelectField</code>
      </li>
    </template>
  </ul>
</template>

<style scoped>
.icon-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 122px), 1fr));
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.icon-grid.is-two-tone {
  --zj-icon-outline: var(--zj-sidebar-icon-outline);
  --zj-icon-detail: var(--zj-sidebar-icon-detail);
}
.icon-grid li {
  display: grid;
  justify-items: center;
  align-content: center;
  gap: 7px;
  min-inline-size: 0;
  min-block-size: 68px;
  padding: 7px 5px;
  border: 1px solid var(--zj-border);
  border-radius: 7px;
  text-align: center;
}
.icon-grid .zj-icon { inline-size: 23px; block-size: 23px; }
.icon-grid code { font: 400 11px/1.4 Consolas, monospace; overflow-wrap: anywhere; }
.icon-label { font-size: 12px; overflow-wrap: anywhere; }
.icon-pair { display: flex; align-items: center; gap: 6px; }
.mirrored { scale: -1 1; }
.turned { rotate: 90deg; }
.select-preview { min-inline-size: 90px; }
.select-preview :deep(.zj-field-label) { display: none; }
.corners-preview { --zj-panel-padding: 0; inline-size: 58px; block-size: 35px; }
</style>
