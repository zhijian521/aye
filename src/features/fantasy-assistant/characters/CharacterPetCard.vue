<script setup lang="ts">
import { computed } from 'vue'

import type { CharacterAsset } from '../../../contracts/characters'
import { vTooltip } from '../../../ui'
import { petCardStats } from './asset-readouts'
import { petIcon, petSkillIcon } from './game-icons'

const props = defineProps<{ pet: CharacterAsset }>()
const emit = defineEmits<{ inspect: [] }>()
const image = computed(() => petIcon(props.pet))
const skills = computed(() => (props.pet.skills ?? []).map(name => ({ name, image: petSkillIcon(name) })))
const stats = computed(() => petCardStats(props.pet))
</script>

<template>
  <button type="button" class="pet-board" aria-haspopup="dialog" :aria-label="`查看 ${pet.name} 的详情`" @click="emit('inspect')">
    <span class="pet-heading">
      <span class="pet-portrait">
        <img v-if="image" :src="image" alt="" width="56" height="56" loading="lazy" />
        <span v-else aria-hidden="true">{{ pet.name.at(0) }}</span>
      </span>
      <span class="pet-identification">
        <span class="pet-slip"><span>{{ pet.name }}</span><span v-if="pet.level != null" class="pet-value">{{ pet.level }} 级</span></span>
        <span class="pet-slip pet-skills" aria-label="已学技能">
          <span v-for="skill in skills" :key="skill.name" v-tooltip="skill.image ? skill.name : undefined">
            <img v-if="skill.image" :src="skill.image" :alt="skill.name" width="24" height="24" loading="lazy" />
            <span v-else>{{ skill.name }}</span>
          </span>
          <span v-if="!skills.length">尚未记录技能</span>
        </span>
      </span>
    </span>
    <span v-if="stats.length" class="pet-stats">
      <span v-for="row in stats" :key="row.label" class="pet-slip"><span>{{ row.label }}</span><span class="pet-value">{{ row.value || '—' }}</span></span>
    </span>
    <span v-else class="pet-empty">尚未记录属性</span>
  </button>
</template>

<style scoped>
.pet-board { display: grid; gap: 7px; inline-size: 100%; min-inline-size: 0; padding: 8px; border: 1px solid var(--zj-border); border-radius: var(--zj-radius); background: var(--zj-panel-background, #d4dcd640); color: inherit; font: inherit; text-align: start; overflow-wrap: anywhere; }
.pet-board:hover { background: #f0f5f250; }
.pet-heading { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 7px; }
.pet-portrait { display: grid; place-items: center; inline-size: 58px; block-size: 58px; background: #f0f5f270; border: 1px solid var(--zj-border); border-radius: var(--zj-radius); }
.pet-portrait img { object-fit: contain; }
.pet-identification { display: grid; gap: 4px; }
.pet-slip { display: flex; align-items: center; justify-content: space-between; gap: 4px; min-block-size: 25px; padding: 2px 4px; border-radius: 5px; background: #323d361c; box-shadow: inset 0 1px #323d361c; font-size: 12px; }
.pet-value { padding: 1px 4px; background: #f0f5f270; border-radius: 4px; font-variant-numeric: tabular-nums; }
.pet-skills { justify-content: start; flex-wrap: wrap; }
.pet-skills img { display: block; object-fit: contain; }
.pet-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px; }
.pet-empty { color: var(--zj-muted); font-size: 12px; }
</style>
