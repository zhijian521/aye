<script setup lang="ts">
import { computed } from 'vue'

import type { CharacterAsset } from '../../../contracts/characters'
import { t } from '../../../localization'
import HoverFlyout from '../../../ui/HoverFlyout.vue'
import CharacterIcon from './CharacterIcon.vue'
import CharacterHistoryAsset from './CharacterHistoryAsset.vue'
import { petCardStats, petDetails } from './asset-readouts'
import { petIcon, petSkillIcon } from './game-icons'

const props = defineProps<{ pet: CharacterAsset }>()
const emit = defineEmits<{ inspect: [] }>()
const image = computed(() => petIcon(props.pet))
const skills = computed(() => (props.pet.skills ?? []).map((name) => ({ name, image: petSkillIcon(name) })))
const details = computed(() => petDetails(props.pet.details))
const stats = computed(() => petCardStats(details.value))
</script>

<template>
    <HoverFlyout variant="detail" :enabled="true">
        <template #default="{ triggerAttrs }">
            <button
                v-bind="triggerAttrs"
                type="button"
                class="pet-board"
                aria-haspopup="dialog"
                :aria-label="t('fantasy.assets.edit', { label: t('fantasy.roster.pets'), name: pet.name })"
                @click="emit('inspect')"
            >
                <span class="pet-heading">
                    <span class="pet-portrait">
                        <CharacterIcon :src="image" :fallback="Array.from(pet.name)[0]" width="56" height="56" />
                    </span>
                    <span class="pet-identification">
                        <span class="pet-slip"
                            ><span>{{ pet.name }}</span
                            ><span v-if="pet.level != null" class="pet-value character-value">{{
                                t('fantasy.roster.levelValue', { level: pet.level })
                            }}</span></span
                        >
                        <span class="pet-slip pet-skills" :aria-label="t('fantasy.assets.learned')">
                            <span v-for="skill in skills" :key="skill.name">
                                <CharacterIcon
                                    :src="skill.image"
                                    :alt="skill.name"
                                    :fallback="skill.name"
                                    width="26"
                                    height="26"
                                />
                            </span>
                            <span v-if="!skills.length">{{ t('fantasy.assets.noSkills') }}</span>
                        </span>
                    </span>
                </span>
                <span v-if="stats.length" class="pet-stats">
                    <span v-for="row in stats" :key="row.label" class="pet-slip"
                        ><span>{{ row.label }}</span
                        ><span class="pet-value" :class="{ 'character-value': row.value }">{{
                            row.value || '—'
                        }}</span></span
                    >
                </span>
                <span v-else class="pet-empty">{{ t('fantasy.assets.noStats') }}</span>
            </button>
        </template>
        <template #content>
            <CharacterHistoryAsset group="pets" :asset="pet" compact />
        </template>
    </HoverFlyout>
</template>

<style scoped>
.pet-board {
    display: grid;
    gap: 7px;
    inline-size: 100%;
    min-inline-size: 0;
    padding: 12px;
    border: 0;
    border-radius: var(--zj-radius);
    color: inherit;
    font: inherit;
    text-align: start;
    overflow-wrap: anywhere;
}
.pet-board:focus-visible {
    outline: 2px solid var(--zj-focus);
}
.pet-heading {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 7px;
}
.pet-portrait {
    display: grid;
    place-items: center;
    inline-size: 58px;
    block-size: 58px;
    background: var(--zj-panel-quiet-background);
    border: 1px solid var(--zj-border);
    border-radius: var(--zj-radius);
}
.pet-portrait :deep(img) {
    object-fit: contain;
    border-radius: var(--zj-control-radius-inner);
}
.pet-identification {
    display: grid;
    gap: 4px;
}
.pet-slip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    min-block-size: 25px;
    padding: 2px 4px;
    border-radius: 5px;
    font-size: var(--zj-text-caption, 12px);
}
.pet-value {
    margin-inline-start: auto;
    font-variant-numeric: tabular-nums;
    max-inline-size: 100%;
}
.pet-skills {
    justify-content: start;
}
.pet-skills :deep(img) {
    display: block;
    border-radius: 4px;
    object-fit: contain;
}
.pet-stats {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 4px;
}
.pet-empty {
    color: var(--zj-muted);
    font-size: var(--zj-text-caption, 12px);
}
</style>
