<script setup lang="ts">
import { computed } from 'vue'

import type { CharacterDraft } from '../../../contracts/characters'
import { t } from '../../../localization'
import { Button, IconButton, vTooltip } from '../../../ui'
import { HistoryIcon, PencilIcon, TrashIcon, UploadIcon } from '../../../ui/icons'
import { schoolSkillIcons } from '../game-asset-catalog'
import { schoolEmblem } from './schools'

const props = defineProps<{ draft: CharacterDraft }>()
const emit = defineEmits<{ edit: []; history: []; share: []; remove: [] }>()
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
        <h2>{{ draft.name }} <small :class="{ recorded: draft.level != null }">{{ draft.level === null ? t('fantasy.roster.noLevel') : t('fantasy.roster.levelValue', { level: draft.level }) }}</small></h2>
        <p>{{ [draft.school, draft.server, draft.guild, draft.gameId && `ID ${draft.gameId}`].filter(Boolean).join(' · ') }}</p>
      </div>
    </div>
    <div class="profile-actions">
      <IconButton v-tooltip="t('fantasy.roster.history')" :label="t('fantasy.roster.history')" :icon="HistoryIcon" aria-haspopup="dialog" @click="emit('history')" />
      <IconButton v-tooltip="t('fantasy.roster.share')" :label="t('fantasy.roster.share')" :icon="UploadIcon" aria-haspopup="dialog" @click="emit('share')" />
      <IconButton v-tooltip="t('fantasy.roster.remove')" :label="t('fantasy.roster.remove')" :icon="TrashIcon" aria-haspopup="dialog" @click="emit('remove')" />
      <Button size="sm" aria-haspopup="dialog" @click="emit('edit')"><template #icon><PencilIcon class="zj-icon" /></template>{{ t('common.edit') }}</Button>
    </div>
  </header>
</template>

<style scoped>
.character-head, .identity, .profile-actions { display: flex; align-items: center; gap: 12px; }
.character-head { flex-wrap: wrap; row-gap: 8px; margin-block-end: 8px; }
.identity { min-width: 0; }
.avatar { display: grid; place-items: center; flex: none; width: 48px; height: 48px; box-shadow: var(--zj-inset-shadow); background: var(--mh-tool-highlight); border-radius: var(--zj-radius); font-size: 22px; }
.avatar img { border-radius: calc(var(--zj-radius) - 2px); }
h2, p { margin: 0; font-weight: 400; line-height: 1.5; }
h2 { font-size: 19px; }
small, p { color: var(--zj-muted); font-size: 13px; }
small.recorded { color: var(--zj-focus); }
small { margin-inline-start: 6px; white-space: nowrap; }
.profile-actions { max-inline-size: 100%; gap: 4px; flex-wrap: wrap; justify-content: flex-end; margin-inline-start: auto; }
</style>
