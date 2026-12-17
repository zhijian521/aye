<script setup lang="ts">
import { computed } from 'vue'

import type { CharacterDraft } from '../../../contracts/characters'
import { t } from '../../../localization'
import { ActionMenu, IconButton, vTooltip } from '../../../ui'
import { HistoryIcon, MoreHorizontalIcon, PencilIcon, TrashIcon, UploadIcon } from '../../../ui/icons'
import { schoolEmblems } from '../game-asset-catalog'
import CharacterIcon from './CharacterIcon.vue'

type Identity = Pick<CharacterDraft, 'name' | 'school' | 'server' | 'guild' | 'gameId'> & { level: number | null | '' }
const props = defineProps<{ draft: Identity; preview?: boolean }>()
const emit = defineEmits<{ edit: []; history: []; share: []; remove: [] }>()
const emblem = computed(() => schoolEmblems.get(props.draft.school.trim()))
const actions = computed(() => [
  { id: 'history', label: t('fantasy.roster.history'), icon: HistoryIcon },
  { id: 'share', label: t('fantasy.roster.share'), icon: UploadIcon },
  { id: 'remove', label: t('fantasy.roster.remove'), icon: TrashIcon },
])
const metadata = computed(() => {
  const { server, guild, gameId } = props.draft
  return [server, guild, gameId && `ID ${gameId}`].filter(Boolean).join(' · ')
})

function selectAction(id: string) {
  if (id === 'history') emit('history')
  else if (id === 'share') emit('share')
  else if (id === 'remove') emit('remove')
}
</script>

<template>
  <header class="character-head" :class="{ preview }">
    <span class="avatar" aria-hidden="true">
      <CharacterIcon :src="emblem" :fallback="Array.from(draft.name)[0] ?? ''" width="42" height="42" />
    </span>
    <h2>
      <span class="name" :title="draft.name">{{ draft.name || t('fantasy.roster.name') }}</span>
      <small :class="{ recorded: !!draft.level }">{{ draft.level ? t('fantasy.roster.levelValue', { level: draft.level }) : t('fantasy.roster.noLevel') }}</small>
      <small v-if="draft.school" class="school" :title="draft.school">{{ draft.school }}</small>
    </h2>
    <p v-if="metadata" :title="metadata">{{ metadata }}</p>
    <div v-if="!preview" class="profile-actions">
      <IconButton v-tooltip="t('common.edit')" :label="t('common.edit')" :icon="PencilIcon" aria-haspopup="dialog" @click="emit('edit')" />
      <ActionMenu :label="t('fantasy.roster.moreActions')" :items="actions" @select="selectAction" v-slot="{ triggerAttrs, openMenu }">
        <IconButton v-bind="triggerAttrs" v-tooltip="t('fantasy.roster.moreActions')" :label="t('fantasy.roster.moreActions')"
          :icon="MoreHorizontalIcon" @click="openMenu" />
      </ActionMenu>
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
  overflow: hidden;
  box-shadow: var(--zj-compact-shadow);
  background: var(--zj-inverse-surface);
  color: var(--zj-inverse-ink);
  border-radius: 50%;
  font-size: 22px;
}
.avatar :deep(img) { display: block; inline-size: 100%; block-size: 100%; object-fit: cover; }
h2, p { margin: 0; white-space: nowrap; font-weight: 400; }
h2 { display: flex; align-items: center; gap: 6px; font-size: var(--zj-text-subtitle, 16px); min-width: 0; }
h2, p { grid-column: 2; }
h2:not(:has(+ p)) { grid-row: 1 / 3; }
.name, .school, p { overflow: hidden; text-overflow: ellipsis; }
small, p { color: var(--zj-muted); font-size: var(--zj-text-caption, 12px); }
small.recorded { color: var(--zj-focus); }
.school { flex: none; max-width: 42%; padding: 1px 6px; border-radius: 99px; background: var(--zj-panel-quiet-background); }
.profile-actions { grid-column: 3; grid-row: 1 / 3; display: flex; gap: 2px; }
.profile-actions > button { border-radius: 50%; }
</style>
