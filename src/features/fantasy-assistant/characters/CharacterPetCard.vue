<script setup lang="ts">
import { computed } from 'vue'

import type { CharacterAsset } from '../../../contracts/characters'
import { t } from '../../../localization'
import HoverFlyout from '../../../ui/HoverFlyout.vue'
import CharacterIcon from './CharacterIcon.vue'
import { petCardStats, petDetails } from './asset-readouts'
import { petIcon, petSkillIcon } from './game-icons'

const props = defineProps<{ pet: CharacterAsset }>()
const emit = defineEmits<{ inspect: [] }>()
const image = computed(() => petIcon(props.pet))
const skills = computed(() => (props.pet.skills ?? []).map(name => ({ name, image: petSkillIcon(name) })))
const details = computed(() => petDetails(props.pet.details))
const stats = computed(() => petCardStats(details.value))
const detailRows = computed(() => details.value.split('\n').map(line => {
  const match = /^([^:：]+)\s*[:：]\s*(.*)$/.exec(line)
  return match ? { label: match[1], value: match[2] } : { label: '', value: line }
}).filter(row => row.label || row.value))
</script>

<template>
  <HoverFlyout variant="detail" :enabled="true">
    <template #default="{ triggerAttrs }">
      <button v-bind="triggerAttrs" type="button" class="pet-board" aria-haspopup="dialog"
        :aria-label="t('fantasy.assets.edit', { label: t('fantasy.roster.pets'), name: pet.name })" @click="emit('inspect')">
        <span class="pet-heading">
          <span class="pet-portrait">
            <CharacterIcon :src="image" :fallback="Array.from(pet.name)[0]" width="56" height="56" />
          </span>
          <span class="pet-identification">
            <span class="pet-slip"><span>{{ pet.name }}</span><span v-if="pet.level != null" class="pet-value character-value">{{ t('fantasy.roster.levelValue', { level: pet.level }) }}</span></span>
            <span class="pet-slip pet-skills" :aria-label="t('fantasy.assets.learned')">
              <span v-for="skill in skills" :key="skill.name">
                <CharacterIcon :src="skill.image" :alt="skill.name" :fallback="skill.name" width="26" height="26" />
              </span>
              <span v-if="!skills.length">{{ t('fantasy.assets.noSkills') }}</span>
            </span>
          </span>
        </span>
        <span v-if="stats.length" class="pet-stats">
          <span v-for="row in stats" :key="row.label" class="pet-slip"><span>{{ row.label }}</span><span class="pet-value" :class="{ 'character-value': row.value }">{{ row.value || '—' }}</span></span>
        </span>
        <span v-else class="pet-empty">{{ t('fantasy.assets.noStats') }}</span>
      </button>
    </template>
    <template #content>
      <div class="pet-details">
        <header class="pet-detail-heading">
          <CharacterIcon :src="image" :fallback="Array.from(pet.name)[0]" width="48" height="48" />
          <div><h2>{{ pet.name }}</h2><p v-if="pet.level != null">{{ t('fantasy.roster.levelValue', { level: pet.level }) }}</p></div>
        </header>
        <section class="pet-detail-skills">
          <h3>{{ t('fantasy.assets.learned') }}</h3>
          <ul v-if="skills.length">
            <li v-for="skill in skills" :key="skill.name">
              <CharacterIcon :src="skill.image" :alt="skill.name" :fallback="skill.name" width="26" height="26" />
              <span>{{ skill.name }}</span>
            </li>
          </ul>
          <p v-else>{{ t('fantasy.assets.noSkills') }}</p>
        </section>
        <dl v-if="detailRows.length">
          <template v-for="(row, index) in detailRows" :key="index">
            <dt v-if="row.label">{{ row.label }}</dt>
            <dd :class="{ note: !row.label }">{{ row.value }}</dd>
          </template>
        </dl>
        <p v-if="!details">{{ t('fantasy.assets.empty') }}</p>
      </div>
    </template>
  </HoverFlyout>
</template>

<style scoped>
.pet-board { display: grid; gap: 7px; inline-size: 100%; min-inline-size: 0; padding: 12px; border: 0; border-radius: var(--zj-radius); color: inherit; font: inherit; text-align: start; overflow-wrap: anywhere; }
.pet-board:focus-visible { outline: 2px solid var(--zj-focus); }
.pet-heading { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 7px; }
.pet-portrait { display: grid; place-items: center; inline-size: 58px; block-size: 58px; background: var(--zj-panel-quiet-background); border: 1px solid var(--zj-border); border-radius: var(--zj-radius); }
.pet-portrait :deep(img) { object-fit: contain; border-radius: var(--zj-control-radius-inner); }
.pet-identification { display: grid; gap: 4px; }
.pet-slip { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px; min-block-size: 25px; padding: 2px 4px; border-radius: 5px; font-size: var(--zj-text-caption, 12px); }
.pet-value { margin-inline-start: auto; font-variant-numeric: tabular-nums; max-inline-size: 100%; }
.pet-skills { justify-content: start; }
.pet-skills :deep(img) { display: block; border-radius: 4px; object-fit: contain; }
.pet-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px; }
.pet-empty { color: var(--zj-muted); font-size: var(--zj-text-caption, 12px); }
.pet-details { display: grid; gap: 11px; font-size: var(--zj-text-control, 13px); line-height: 1.5; overflow-wrap: anywhere; color: var(--zj-ink); }
.pet-detail-heading { display: flex; align-items: center; gap: 10px; }
.pet-detail-heading :deep(img) { flex: none; object-fit: contain; border-radius: var(--zj-control-radius-inner); }
.pet-detail-heading h2 { margin: 0; font-size: var(--zj-text-subtitle, 16px); font-weight: 400; color: var(--zj-focus); }
.pet-detail-heading p, .pet-detail-skills p, .pet-details > p { margin: 2px 0 0; font-size: var(--zj-text-caption, 12px); color: var(--zj-muted); }
.pet-detail-skills { display: grid; gap: 6px; }
.pet-detail-skills h3 { margin: 0; font-size: var(--zj-text-caption, 12px); font-weight: 400; color: var(--zj-muted); }
.pet-detail-skills ul { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 10px; margin: 0; padding: 0; list-style: none; }
.pet-detail-skills li { display: flex; min-width: 0; align-items: center; gap: 6px; }
.pet-detail-skills li :deep(img) { flex: none; border-radius: 4px; object-fit: contain; }
.pet-detail-skills li span { min-width: 0; }
.pet-details dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 5px 9px; align-items: baseline; margin: 0; }
.pet-details dt { justify-self: start; padding: 1px 6px; border-radius: 5px; background: color-mix(in srgb, var(--zj-focus) 12%, transparent); color: var(--zj-focus); font-size: var(--zj-text-caption, 12px); }
.pet-details dd { min-width: 0; margin: 0; font-variant-numeric: tabular-nums; }
.pet-details dd.note { grid-column: 1 / -1; color: var(--zj-muted); font-size: var(--zj-text-caption, 12px); }
</style>
