<script setup lang="ts">
import { ref } from 'vue'
import { t } from '../../../localization'

import { PageHeading, ShortcutCard, StatusBadge } from '../../../ui'
import type { ShortcutItem } from '../../../ui'

const noticeUrl = 'https://xyq.163.com/news/update/'

const props = defineProps<{
    title: string
    items: readonly ShortcutItem[]
    noticeId: string
    openNotice?: () => Promise<void>
}>()
const emit = defineEmits<{ select: [id: string] }>()
const noticeFailed = ref(false)
let opening = false

async function selectTool(id: string) {
    if (id !== props.noticeId) {
        emit('select', id)
        return
    }
    if (!props.openNotice) {
        window.open(noticeUrl, '_blank', 'noopener,noreferrer')
        return
    }
    if (opening) return
    opening = true
    noticeFailed.value = false
    try {
        await props.openNotice()
    } catch {
        noticeFailed.value = true
    } finally {
        opening = false
    }
}
</script>

<template>
    <div class="mh-tool">
        <PageHeading :title="title" />
        <ShortcutCard :items="items" @select="selectTool" />
        <StatusBadge v-if="noticeFailed" class="notice-error" tone="danger" variant="raised" role="alert">
            {{ t('fantasy.maintenance.browserFailed') }}
        </StatusBadge>
    </div>
</template>

<style src="./tools.css" scoped></style>
<style scoped>
.notice-error {
    justify-self: start;
}
</style>
