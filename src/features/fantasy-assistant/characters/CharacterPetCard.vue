<script setup lang="ts">
import { computed } from 'vue'

import type { CharacterAsset } from '../../../contracts/characters'
import { t } from '../../../localization'
import HoverFlyout from '../../../ui/HoverFlyout.vue'
import CharacterIcon from './CharacterIcon.vue'
import { petCardStats, petDetails, petPreview } from './asset-readouts'
import { petIcon, petSkillIcon } from './game-icons'

const props = defineProps<{ pet: CharacterAsset }>()
const emit = defineEmits<{ inspect: [] }>()
const image = computed(() => petIcon(props.pet))
const skills = computed(() => (props.pet.skills ?? []).map((name) => ({ name, image: petSkillIcon(name) })))
const details = computed(() => petDetails(props.pet.details))
const stats = computed(() => petCardStats(details.value))
const preview = computed(() => petPreview(details.value))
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
            <div class="pet-details">
                <header class="pet-detail-heading">
                    <CharacterIcon :src="image" :fallback="Array.from(pet.name)[0]" width="48" height="48" />
                    <div>
                        <h2>{{ pet.name }}</h2>
                        <p v-if="pet.level != null">{{ t('fantasy.roster.levelValue', { level: pet.level }) }}</p>
                    </div>
                </header>
                <section class="pet-detail-skills">
                    <h3>{{ t('fantasy.assets.learned') }}</h3>
                    <ul v-if="skills.length">
                        <li v-for="skill in skills" :key="skill.name">
                            <CharacterIcon
                                :src="skill.image"
                                :alt="skill.name"
                                :fallback="skill.name"
                                width="26"
                                height="26"
                            />
                            <span>{{ skill.name }}</span>
                        </li>
                    </ul>
                    <p v-else>{{ t('fantasy.assets.noSkills') }}</p>
                </section>
                <div v-if="preview.columns.length" class="pet-detail-columns">
                    <section v-for="column in preview.columns" :key="column.title">
                        <h3>{{ t(column.title) }}</h3>
                        <dl>
                            <template v-for="(row, index) in column.rows" :key="index">
                                <dt>{{ row.label }}</dt>
                                <dd>{{ row.value }}</dd>
                            </template>
                        </dl>
                    </section>
                </div>
                <dl v-if="preview.other.length" class="pet-detail-other">
                    <div v-for="(row, index) in preview.other" :key="index" :class="{ note: !row.label }">
                        <dt v-if="row.label">{{ row.label }}</dt>
                        <dd>{{ row.value }}</dd>
                    </div>
                </dl>
                <p v-if="!details">{{ t('fantasy.assets.empty') }}</p>
            </div>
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
.pet-details {
    display: grid;
    gap: 11px;
    font-size: var(--zj-text-control, 13px);
    line-height: 1.5;
    overflow-wrap: anywhere;
    color: var(--zj-ink);
}
.pet-detail-heading {
    display: flex;
    align-items: center;
    gap: 10px;
}
.pet-detail-heading :deep(img) {
    flex: none;
    object-fit: contain;
    border-radius: var(--zj-control-radius-inner);
}
.pet-detail-heading h2 {
    margin: 0;
    font-size: var(--zj-text-subtitle, 16px);
    font-weight: 400;
    color: var(--zj-focus);
}
.pet-detail-heading p,
.pet-detail-skills p,
.pet-details > p {
    margin: 2px 0 0;
    font-size: var(--zj-text-caption, 12px);
    color: var(--zj-muted);
}
.pet-detail-skills {
    display: grid;
    gap: 6px;
}
.pet-details h3 {
    margin: 0;
    font-size: var(--zj-text-caption, 12px);
    font-weight: 400;
    color: var(--zj-muted);
}
.pet-detail-skills ul {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px 10px;
    margin: 0;
    padding: 0;
    list-style: none;
}
.pet-detail-skills li {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: 6px;
}
.pet-detail-skills li :deep(img) {
    flex: none;
    border-radius: 4px;
    object-fit: contain;
}
.pet-detail-skills li span {
    min-width: 0;
}
.pet-board + :deep(.detail-flyout:has(.pet-detail-columns > :nth-child(3))) {
    inline-size: min(26rem, calc(100vw - 16px));
}
.pet-detail-columns,
.pet-detail-other {
    border-top: 1px solid var(--zj-border);
    padding-block-start: 10px;
}
.pet-detail-columns {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
    gap: 12px;
}
.pet-detail-columns section + section {
    padding-inline-start: 12px;
    border-inline-start: 1px solid var(--zj-border);
}
.pet-detail-columns h3 {
    width: fit-content;
    padding: 1px 6px;
    border-radius: 5px;
    color: var(--zj-focus);
    background: color-mix(in srgb, currentColor 12%, transparent);
}
.pet-detail-columns dl {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: baseline;
    gap: 5px 6px;
    margin: 7px 0 0;
}
.pet-details dt {
    color: var(--zj-muted);
    font-size: var(--zj-text-caption, 12px);
}
.pet-details dd {
    min-width: 0;
    margin: 0;
    font-variant-numeric: tabular-nums;
    text-align: end;
}
.pet-detail-other {
    display: flex;
    flex-wrap: wrap;
    gap: 5px 14px;
    margin: 0;
}
.pet-detail-other > div {
    display: flex;
    align-items: baseline;
    gap: 6px;
    min-width: 0;
}
.pet-detail-other .note {
    flex-basis: 100%;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption, 12px);
}
.pet-detail-other dd {
    text-align: start;
}
</style>
