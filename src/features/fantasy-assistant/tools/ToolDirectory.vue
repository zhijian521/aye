<script setup lang="ts">
import { computed, ref } from 'vue'
import { t } from '../../../localization'

import type { MaintenanceViewer } from '../../../contracts/maintenance'
import { PageHeading, ShortcutCard } from '../../../ui'
import type { ShortcutItem } from '../../../ui'
import MaintenanceDialog from './MaintenanceDialog.vue'

const props = defineProps<{
  title: string
  items: readonly ShortcutItem[]
  noticeId: string
  noticeViewer?: MaintenanceViewer
}>()
const emit = defineEmits<{ select: [id: string] }>()
const noticeOpen = ref(false)
const noticeTitle = computed(() => props.items.find(({ id }) => id === props.noticeId)?.label ?? t('nav.maintenance'))

function selectTool(id: string) {
  if (id === props.noticeId) noticeOpen.value = true
  else emit('select', id)
}
</script>

<template>
  <div class="mh-tool">
    <PageHeading :title="title" />
    <ShortcutCard :items="items" @select="selectTool" />
    <MaintenanceDialog v-model:open="noticeOpen" :title="noticeTitle" :viewer="noticeViewer" />
  </div>
</template>

<style src="./tools.css" scoped></style>
