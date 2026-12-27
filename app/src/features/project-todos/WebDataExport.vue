<script setup lang="ts">
import { ref } from 'vue'
import { Button, InlineNotice, SurfacePanel } from '../../ui'
import { t } from '../../localization'
import { readLocalProjectBoard, validateWebBoard } from './local-project-todos'

const error = ref('')
async function download() {
    error.value = ''
    try {
        const board = await readLocalProjectBoard()
        validateWebBoard(board)
        const source = JSON.stringify({ projects: board.projects, revision: board.revision })
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source))
        const checksum = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
        const file = { format: 'aye-web-todos', version: 1, source, checksum }
        const url = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' }))
        const a = document.createElement('a')
        a.href = url
        a.download = 'aye-web-todos.json'
        a.click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (cause) {
        error.value = cause instanceof Error ? cause.message : t('todos.localReadError')
    }
}
</script>
<template>
    <SurfacePanel as="section" variant="quiet" :aria-label="t('todos.dataSettings')">
        <p>{{ t('todos.webPreview') }}</p>
        <Button @click="download">{{ t('todos.webExport') }}</Button>
        <InlineNotice v-if="error" tone="warning" role="alert">{{ error }}</InlineNotice>
    </SurfacePanel>
</template>
