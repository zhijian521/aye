<script setup lang="ts">
import { computed, useTemplateRef, watch } from 'vue'

import type { CharacterDraft } from '../../../contracts/characters'
import { t } from '../../../localization'
import { SegmentedControl } from '../../../ui'
import { profileLabel } from './roster'

const props = defineProps<{ roles: CharacterDraft[] }>()
const selected = defineModel<string>({ required: true })
const track = useTemplateRef<HTMLElement>('track')
const options = computed(() => props.roles.map(role => ({ value: role.id, label: profileLabel(role, props.roles) })))

function scrollRoles(event: WheelEvent) {
  const el = track.value
  if (!el || event.ctrlKey || event.shiftKey || event.deltaX || !event.deltaY || el.scrollWidth <= el.clientWidth) return
  const before = el.scrollLeft
  el.scrollLeft += event.deltaY
  if (before !== el.scrollLeft) event.preventDefault()
}

watch([track, selected, options], () => {
  track.value?.querySelector('input:checked')?.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}, { flush: 'post' })
</script>

<template>
  <div ref="track" class="roster-track" @wheel="scrollRoles">
    <SegmentedControl v-model="selected" :label="t('fantasy.roster.choose')" :options="options" />
  </div>
</template>

<style scoped>
.roster-track { display: flex; min-inline-size: 0; overflow-x: auto; border-radius: var(--zj-radius); scrollbar-width: none; }
.roster-track .segmented-control { flex: none; flex-wrap: nowrap; max-inline-size: none; }
.roster-track :deep(.segment-face > span) { max-inline-size: min(220px, 45cqi); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
