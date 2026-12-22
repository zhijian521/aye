<script setup lang="ts">
import { computed, ref } from 'vue'
import { DragDropProvider, type DragEndEvent } from '@dnd-kit/vue'
import { gridSensors } from '../../../shared/sortable-grid'
import { t } from '../../../localization'
import { Button, Dialog, IconButton, vTooltip } from '../../../ui'
import { BookOpenIcon, ChartLineIcon, PackageIcon, PencilIcon, TargetIcon, UserIcon, WalletIcon } from '../../../ui/icons'
import { savedShortcuts, savePreference } from '../preferences'
import ShortcutOption from './ShortcutOption.vue'

defineEmits<{ visit: [id: string] }>()
const ids = ['earnings', 'accounts', 'warehouse', 'characters', 'prices', 'goals'] as const
const icons = { earnings: BookOpenIcon, accounts: WalletIcon, warehouse: PackageIcon, characters: UserIcon, prices: ChartLineIcon, goals: TargetIcon }
const label = (id: typeof ids[number]) => id === 'earnings' ? t('fantasy.desk.ledger') : t(`nav.${id}`)
const selected = ref(savedShortcuts())
const visible = computed(() => [...selected.value].filter((id): id is typeof ids[number] => ids.some(key => key === id)))
const editing = ref(false)
const draft = ref([...ids])
const enabled = ref(new Set<string>())
const failed = ref(false)
function edit() {
  draft.value = [...visible.value, ...ids.filter(id => !selected.value.has(id))]
  enabled.value = new Set(visible.value)
  failed.value = false
  editing.value = true
}
function reorder({ operation: { source, target }, canceled }: DragEndEvent) {
  if (canceled || !source || !target || source.id === target.id) return
  const from = draft.value.findIndex(id => id === source.id)
  const to = draft.value.findIndex(id => id === target.id)
  if (from >= 0 && to >= 0) draft.value.splice(to, 0, ...draft.value.splice(from, 1))
}
function save() {
  const keys = draft.value.filter(id => enabled.value.has(id))
  if (!savePreference('shortcuts', JSON.stringify(keys))) { failed.value = true; return }
  selected.value = new Set(keys)
  editing.value = false
}
</script>
<template>
  <section class="shortcuts" :aria-label="t('fantasy.desk.shortcuts')">
    <div class="links">
      <Button v-for="id in visible" :key="id" size="sm" variant="ghost" :aria-label="label(id)" v-tooltip="label(id)" @click="$emit('visit', id)">
        <template #icon><component :is="icons[id]" class="zj-icon" aria-hidden="true" /></template>
        <span class="caption">{{ id === 'earnings' ? t('fantasy.panorama.ledger') : label(id) }}</span>
      </Button>
    </div>
    <IconButton :icon="PencilIcon" size="sm" :label="t('fantasy.desk.edit')" v-tooltip="t('fantasy.desk.edit')" @click="edit" />
    <Dialog v-model:open="editing" :title="t('fantasy.desk.edit')" :description="t('fantasy.desk.drag')">
      <DragDropProvider :sensors="gridSensors" @drag-end="reorder">
        <ShortcutOption v-for="(id, index) in draft" :id="id" :key="id" :index="index" :label="label(id)" :enabled="enabled.has(id)"
          @toggle="enabled.has(id) ? enabled.delete(id) : enabled.add(id)" />
      </DragDropProvider>
      <p v-if="failed" role="alert">{{ t('fantasy.biz.failed') }}</p>
      <template #footer><Button @click="editing = false">{{ t('common.cancel') }}</Button><Button variant="primary" @click="save">{{ t('common.save') }}</Button></template>
    </Dialog>
  </section>
</template>
<style scoped>
.shortcuts, .links { display: flex; align-items: center; flex-wrap: wrap; gap: 2px; }
.shortcuts { padding-inline-end: 8px; border-inline-end: 1px solid var(--zj-border); }
@container overview (max-width: 840px) {
  .caption { display: none; }
  .links :deep(.zj-button) { gap: 0; width: 30px; padding: 0; }
}
:root[lang="en-US"] .caption { display: none; }
</style>
