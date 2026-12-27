<script setup lang="ts">
import { ref, shallowRef, watch } from 'vue'

import type { CharacterDraft } from '../../../contracts/characters'
import { t } from '../../../localization'
import { Button, Checkbox, Dialog, SurfacePanel } from '../../../ui'
import { renderProfileCard } from './profile-card'

const props = defineProps<{ draft: CharacterDraft }>()
const open = defineModel<boolean>('open', { required: true })
const server = ref(false)
const zoom = ref(false)
const sheet = ref<InstanceType<typeof SurfacePanel>>()
const preview = ref<HTMLElement>()
const png = shallowRef<Blob>()
const retry = ref(0)
const error = ref('')
const message = ref('')
const copying = ref(false)
const canCopy = typeof ClipboardItem === 'function' && typeof navigator.clipboard?.write === 'function'

watch(
    [open, server, retry, () => props.draft],
    async ([visible, showServer], _, onCleanup) => {
        let active = true
        onCleanup(() => {
            active = false
        })
        png.value = undefined
        if (!visible) preview.value?.replaceChildren()
        message.value = error.value = ''
        if (!visible || !preview.value || !sheet.value) {
            zoom.value = false
            server.value = false
            return
        }
        try {
            const card = await renderProfileCard(props.draft, showServer, getComputedStyle(sheet.value.$el))
            if (!active) return
            preview.value.replaceChildren(card.canvas)
            png.value = card.blob
        } catch (cause) {
            if (!active) return
            preview.value?.replaceChildren()
            error.value = t(
                cause instanceof Error && cause.message === 'card-too-long'
                    ? 'fantasy.share.long'
                    : 'fantasy.share.failed',
            )
        }
    },
    { flush: 'post' },
)

async function copy() {
    if (!png.value || copying.value) return
    copying.value = true
    message.value = ''
    try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': png.value })])
        message.value = t('fantasy.share.copied')
    } catch {
        message.value = t('fantasy.share.denied')
    } finally {
        copying.value = false
    }
}

function download() {
    if (!png.value) return
    const link = document.createElement('a')
    link.href = URL.createObjectURL(png.value)
    link.download = 'aye-character.png'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    message.value = t('fantasy.share.downloaded')
}
</script>

<template>
    <Dialog
        class="share"
        v-model:open="open"
        :title="t('fantasy.share.title')"
        :description="t('fantasy.share.note')"
        :dismissible="!copying"
        size="lg"
    >
        <SurfacePanel
            ref="sheet"
            variant="raised"
            class="preview"
            :class="{ zoom }"
            :aria-busy="!png"
            role="img"
            :aria-label="t('fantasy.share.preview')"
        >
            <div ref="preview" />
        </SurfacePanel>
        <div v-if="error" role="alert">
            {{ error }} <Button size="sm" @click="retry++">{{ t('common.retry') }}</Button>
        </div>
        <span v-else-if="!png" role="status">{{ t('fantasy.share.rendering') }}</span>
        <template #footer>
            <div class="controls">
                <span v-if="message" role="status">{{ message }}</span>
                <Checkbox v-model="server" :disabled="copying || !draft.server" :label="t('fantasy.share.server')" />
                <Button variant="ghost" :disabled="!png" @click="zoom = !zoom">{{
                    t(zoom ? 'fantasy.share.fit' : 'fantasy.share.zoom')
                }}</Button>
                <Button :disabled="!png || copying" @click="download">{{ t('fantasy.share.download') }}</Button>
                <Button v-if="canCopy" variant="primary" :disabled="!png" :loading="copying" @click="copy">{{
                    t('fantasy.share.copy')
                }}</Button>
            </div>
        </template>
    </Dialog>
</template>

<style scoped>
.share.is-lg {
    --_dialog-width: 66rem;
}
.share :deep(.zj-dialog-frame) {
    block-size: min(820px, calc(100dvh - 34px));
}
.share :deep(.zj-dialog-body) {
    flex: 1;
}
.preview {
    --zj-panel-padding: 0;
    --zj-panel-radius: 14px;
    overflow: hidden;
}
.preview.zoom {
    min-inline-size: max(1080px, 135%);
}
.preview[aria-busy='true'] {
    visibility: hidden;
}
.preview :deep(canvas) {
    display: block;
    width: 100%;
}
.controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: end;
    gap: 10px;
    width: 100%;
}
.controls > :first-child:not(button) {
    margin-inline-end: auto;
}
[role='status'] {
    flex-basis: 100%;
    font-size: var(--zj-text-control, 13px);
    color: var(--zj-muted);
}
</style>
