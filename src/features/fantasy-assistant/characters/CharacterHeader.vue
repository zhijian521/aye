<script setup lang="ts">
import { computed } from 'vue'

import type { CharacterDraft } from '../../../contracts/characters'
import { t } from '../../../localization'
import { IconButton, vTooltip } from '../../../ui'
import { HistoryIcon, PencilIcon, TrashIcon, UploadIcon } from '../../../ui/icons'
import { schoolEmblems } from '../game-asset-catalog'
import CharacterIcon from './CharacterIcon.vue'

type Identity = Pick<CharacterDraft, 'name' | 'school' | 'server' | 'guild' | 'gameId'> & { level: number | null | '' }
const props = defineProps<{ draft: Identity; preview?: boolean }>()
const emit = defineEmits<{ edit: []; history: []; share: []; remove: [] }>()
const emblem = computed(() => schoolEmblems.get(props.draft.school.trim()))
const metadata = computed(() => {
  const { server, guild, gameId } = props.draft
  return [server, guild, gameId && `ID ${gameId}`].filter(Boolean).join(' · ')
})
</script>

<template>
  <header class="character-head" :class="{ preview }">
    <span class="avatar" aria-hidden="true">
      <CharacterIcon :src="emblem" :fallback="Array.from(draft.name)[0] ?? ''" width="34" height="34" />
    </span>
    <h2>
      <span class="name" :title="draft.name">{{ draft.name || t('fantasy.roster.name') }}</span>
      <small :class="{ recorded: !!draft.level }">{{ draft.level ? t('fantasy.roster.levelValue', { level: draft.level }) : t('fantasy.roster.noLevel') }}</small>
      <small v-if="draft.school" class="school" :title="draft.school">{{ draft.school }}</small>
    </h2>
    <p v-if="metadata" :title="metadata">{{ metadata }}</p>
    <div v-if="!preview" class="profile-actions">
      <IconButton v-tooltip="t('fantasy.roster.history')" :label="t('fantasy.roster.history')" :icon="HistoryIcon" aria-haspopup="dialog" @click="emit('history')" />
      <IconButton v-tooltip="t('fantasy.roster.share')" :label="t('fantasy.roster.share')" :icon="UploadIcon" aria-haspopup="dialog" @click="emit('share')" />
      <IconButton v-tooltip="t('common.edit')" :label="t('common.edit')" :icon="PencilIcon" aria-haspopup="dialog" @click="emit('edit')" />
      <IconButton v-tooltip="t('fantasy.roster.remove')" :label="t('fantasy.roster.remove')" :icon="TrashIcon" aria-haspopup="dialog" @click="emit('remove')" />
    </div>
  </header>
</template>

<style scoped>
.character-head {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  grid-template-rows: 23px 19px;
  align-items: center;
  gap: 0 8px;
  padding: 12px 12px 8px;
  min-width: 0;
}
.preview { padding: 0; margin-bottom: 16px; }
.avatar {
  grid-row: 1 / 3;
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  box-shadow: var(--zj-inset-shadow);
  background: var(--mh-tool-highlight);
  border-radius: 50%;
  font-size: 22px;
}
h2, p { margin: 0; white-space: nowrap; font-weight: 400; }
h2 { display: flex; align-items: center; gap: 6px; font-size: 16px; min-width: 0; }
h2, p { grid-column: 2; }
h2:not(:has(+ p)) { grid-row: 1 / 3; }
.name, .school, p { overflow: hidden; text-overflow: ellipsis; }
small, p { color: var(--zj-muted); font-size: 12px; }
small.recorded { color: var(--zj-focus); }
.school { flex: none; max-width: 42%; padding: 1px 6px; border-radius: 99px; background: var(--zj-panel-quiet-background); }
.profile-actions { grid-column: 3; grid-row: 1 / 3; display: flex; gap: 2px; }
.profile-actions button { border-radius: 50%; }
</style>
