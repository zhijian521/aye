<script setup lang="ts">
import { computed } from 'vue'

import type { CharacterDraft } from '../../../contracts/characters'
import { t } from '../../../localization'
import { Button, IconButton, vTooltip } from '../../../ui'
import { ArchiveIcon, HistoryIcon, PencilIcon, TrashIcon, UploadIcon } from '../../../ui/icons'
import { schoolSkillIcons } from '../game-asset-catalog'
import { schoolEmblem } from './schools'

const props = defineProps<{ draft: CharacterDraft }>()
const emit = defineEmits<{ edit: []; history: []; share: []; archive: []; remove: [] }>()
const emblem = computed(() => schoolEmblem(props.draft.school, schoolSkillIcons))
</script>

<template>
  <header class="character-head">
    <div class="identity">
      <span class="avatar" aria-hidden="true">
        <img v-if="emblem" :src="emblem" alt="" width="44" height="44" />
        <template v-else>{{ Array.from(draft.name)[0] }}</template>
      </span>
      <div>
        <h2>{{ draft.name }} <small>{{ draft.level === null ? t('fantasy.roster.noLevel') : t('fantasy.roster.levelValue', { level: draft.level }) }}</small></h2>
        <p>{{ [draft.school, draft.server, draft.guild, draft.gameId && `ID ${draft.gameId}`].filter(Boolean).join(' · ') }}</p>
      </div>
    </div>
    <div class="profile-actions">
      <Button size="sm" aria-haspopup="dialog" @click="emit('edit')"><template #icon><PencilIcon class="zj-icon" /></template>{{ t('fantasy.roster.edit') }}</Button>
      <IconButton v-tooltip="t('fantasy.roster.history')" :label="t('fantasy.roster.history')" :icon="HistoryIcon" aria-haspopup="dialog" @click="emit('history')" />
      <IconButton v-tooltip="t('fantasy.roster.share')" :label="t('fantasy.roster.share')" :icon="UploadIcon" aria-haspopup="dialog" @click="emit('share')" />
      <template v-if="draft.archived">
        <Button size="sm" @click="emit('archive')">{{ t('fantasy.roster.restore') }}</Button>
        <IconButton v-tooltip="t('fantasy.roster.remove')" :label="t('fantasy.roster.remove')" :icon="TrashIcon" aria-haspopup="dialog" @click="emit('remove')" />
      </template>
      <IconButton v-else v-tooltip="t('fantasy.roster.archive')" :label="t('fantasy.roster.archive')" :icon="ArchiveIcon" aria-haspopup="dialog" @click="emit('archive')" />
    </div>
  </header>
</template>

<style scoped>
.character-head, .identity, .profile-actions { display: flex; align-items: center; gap: 12px; }
.character-head { justify-content: space-between; margin-block-end: 8px; }
.identity { min-width: 0; }
.avatar { display: grid; place-items: center; flex: none; width: 48px; height: 48px; box-shadow: var(--zj-inset-shadow); background: var(--mh-tool-highlight); border-radius: var(--zj-radius); font-size: 22px; }
.avatar img { border-radius: calc(var(--zj-radius) - 2px); }
h2, p { margin: 0; font-weight: 400; line-height: 1.5; }
h2 { font-size: 19px; }
small, p { color: var(--zj-muted); font-size: 13px; }
small { margin-inline-start: 6px; white-space: nowrap; }
.profile-actions { flex: none; gap: 4px; flex-wrap: wrap; }
@container character-page (max-width: 690px) {
  .character-head { align-items: start; flex-direction: column; gap: 8px; }
}
</style>
