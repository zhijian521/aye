<script setup lang="ts">
import { computed, useId, useTemplateRef, watchPostEffect } from 'vue'

import type { CharacterDraft } from '../../../contracts/characters'
import { t } from '../../../localization'
import { SegmentedControl } from '../../../ui'
import { profileLabel } from './roster'

const props = defineProps<{ roles: CharacterDraft[] }>()
const selected = defineModel<string>({ required: true })
const group = useId()
const track = useTemplateRef<HTMLElement>('track')
const current = computed(() => props.roles.find(r => r.id === selected.value))
const visible = computed(() => props.roles.filter(role => role.archived === current.value?.archived)
  .map(role => ({ id: role.id, label: profileLabel(role, props.roles) })))
const options = computed(() => [false, true].map(archived => {
  const roles = props.roles.filter(role => role.archived === archived)
  return { value: String(archived), label: `${t(archived ? 'fantasy.link.archived' : 'fantasy.roster.active')} ${roles.length}`, disabled: !roles.length }
}))

function switchGroup(value: string) {
  const first = props.roles.find(role => String(role.archived) === value)
  if (first) selected.value = first.id
}

watchPostEffect(() => {
  if (current.value) track.value?.querySelector('input:checked')?.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
})
</script>

<template>
  <div class="roster">
    <SegmentedControl :label="t('fantasy.roster.status')" :model-value="String(current?.archived)" :options="options" @update:model-value="switchGroup" />
    <div ref="track" class="roster-track" role="radiogroup" :aria-label="t('fantasy.roster.choose')">
      <label v-for="role in visible" :key="role.id" :title="role.label">
        <input v-model="selected" type="radio" :name="group" :value="role.id" :aria-label="role.label" />
        <span>{{ role.label }}</span>
      </label>
    </div>
  </div>
</template>

<style scoped>
.roster { display: flex; align-items: center; gap: 14px; min-inline-size: 0; }
.roster-track { display: flex; flex: 1; gap: 6px; min-inline-size: 0; padding: 5px; overflow-x: auto; scrollbar-width: thin; }
.roster-track label { flex: none; position: relative; max-inline-size: min(240px, 100%); cursor: pointer; }
.roster-track input { position: absolute; inset: 0; margin: 0; inline-size: 100%; block-size: 100%; opacity: 0; cursor: pointer; }
.roster-track span { display: block; padding: 7px 12px; border-radius: var(--zj-radius); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; color: var(--zj-muted); }
.roster-track label:hover span { background: var(--zj-menu-hover); }
.roster-track input:checked + span { color: var(--zj-ink); background: var(--mh-tool-highlight); box-shadow: var(--zj-inset-shadow); }
.roster-track input:focus-visible + span { outline: 2px solid var(--zj-ink); outline-offset: 2px; }
@container character-page (max-width: 570px) {
  .roster { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .roster > :first-child { justify-self: start; }
}
</style>
