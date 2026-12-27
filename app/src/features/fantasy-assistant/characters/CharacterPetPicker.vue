<script setup lang="ts">
import { computed, ref } from 'vue'

import { t } from '../../../localization'
import { Dialog, TextField } from '../../../ui'
import { petPortraitIcons, petSkillIcons } from '../game-asset-catalog'
import CharacterIcon from './CharacterIcon.vue'

const props = defineProps<{ portrait: string; skills: string[]; replace?: string }>()
const emit = defineEmits<{ choose: [value: string]; close: [] }>()
const search = ref('')
const title = computed(() =>
    props.replace ? t('fantasy.assets.replaceSkill', { name: props.replace }) : t('fantasy.assets.choosePortrait'),
)
const entries = computed(() =>
    props.replace
        ? petSkillIcons.map(({ displayName, image }) => ({
              value: displayName,
              name: displayName,
              image,
              used: props.skills.includes(displayName),
          }))
        : petPortraitIcons.map(({ id, name, image }) => ({ value: id, name, image, used: props.portrait === id })),
)
const matches = computed(() => entries.value.filter((item) => item.name.includes(search.value.trim())))
</script>

<template>
    <Dialog :open="true" :title="title" @update:open="emit('close')">
        <TextField v-model="search" autofocus :label="t('fantasy.assets.search')" @keydown.enter.prevent />
        <div class="choices">
            <button
                v-for="(entry, i) in matches"
                :key="i"
                type="button"
                :disabled="entry.used"
                @click="emit('choose', entry.value)"
            >
                <CharacterIcon :src="entry.image" fallback="" width="38" height="38" />
                {{ entry.name }}
            </button>
        </div>
        <p v-if="!matches.length" role="status">{{ t('fantasy.assets.noMatch') }}</p>
    </Dialog>
</template>

<style scoped>
.choices {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(80px, 1fr));
    gap: 6px;
    margin-top: 12px;
    max-height: min(44dvh, 380px);
    overflow: auto;
    overscroll-behavior: contain;
    padding: 3px;
}
button {
    display: grid;
    justify-items: center;
    align-content: center;
    gap: 5px;
    padding: 6px;
    border: 0;
    border-radius: var(--zj-radius);
    background: var(--zj-panel-quiet-background);
    color: var(--zj-ink);
    font-size: var(--zj-text-caption, 12px);
    overflow-wrap: anywhere;
}
button:enabled:hover {
    background: var(--zj-menu-hover);
}
button:focus-visible {
    outline: 2px solid var(--zj-focus);
}
button:disabled {
    opacity: 0.55;
}
</style>
