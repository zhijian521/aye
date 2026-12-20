<script setup lang="ts">
import { computed } from 'vue'
import { lifeSkillIcons, schoolSkillIcons, storySkillIcons } from '../game-asset-catalog'
import { goalSymbol } from './goal-options'
import type { GoalEntry } from './progress'

const props = defineProps<{ entry: GoalEntry }>()
const symbol = computed(() => goalSymbol(props.entry))
const image = computed(() => {
  const { draft } = props.entry.record
  if (draft.kind !== 'character' || !draft.metric) return
  const { group, name } = draft.metric
  if (group === 'life-skills') return lifeSkillIcons.get(name)
  if (group === 'school-skills') return schoolSkillIcons.get(name)
  if (group === 'story-skills') return storySkillIcons.get(name)
})
</script>

<template>
  <span class="symbol" :data-tone="symbol.tone" aria-hidden="true">
    <img v-if="image" :src="image" alt="" />
    <component v-else :is="symbol.icon" class="zj-icon" />
  </span>
</template>

<style scoped>
.symbol { display: grid; place-items: center; flex: none; inline-size: 36px; block-size: 36px; border-radius: var(--zj-radius); background: var(--zj-control-track); }
.symbol[data-tone="success"] { color: var(--zj-status-success-ink); background: var(--zj-status-success-surface); }
.symbol[data-tone="warning"] { color: var(--zj-status-warning-ink); background: var(--zj-status-warning-surface); }
img { inline-size: 100%; block-size: 100%; border-radius: inherit; object-fit: cover; }
.zj-icon { inline-size: 20px; block-size: 20px; }
</style>
