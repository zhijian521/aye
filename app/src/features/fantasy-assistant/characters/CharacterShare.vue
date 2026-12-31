<script setup lang="ts">
import { ref, shallowRef, watch } from 'vue'

import type { CharacterDraft } from '../../../contracts/characters'
import { t } from '../../../localization'
import { Button, Checkbox, Dialog, SurfacePanel } from '../../../ui'
import { encodeProfileCard, renderProfileCard } from './profile-card'

const props = defineProps<{ draft: CharacterDraft }>()
const open = defineModel<boolean>('open', { required: true })
const server = ref(false)
const zoom = ref(false)
const sheet = ref<InstanceType<typeof SurfacePanel>>()
const preview = ref<HTMLElement>()
const card = shallowRef<HTMLCanvasElement>()
let png: Blob | undefined
const retry = ref(0)
const error = ref('')
const message = ref('')
const exporting = ref<'copy' | 'download'>()
const canCopy = typeof ClipboardItem === 'function' && typeof navigator.clipboard?.write === 'function'

watch(
    [open, server, retry, () => props.draft],
    async ([visible, showServer], _, onCleanup) => {
        let active = true
        onCleanup(() => {
            active = false
        })
        png = undefined
        card.value = undefined
        preview.value?.replaceChildren()
        message.value = error.value = ''
        if (!visible || !preview.value || !sheet.value) {
            zoom.value = false
            server.value = false
            return
        }
        try {
            const canvas = await renderProfileCard(props.draft, showServer, getComputedStyle(sheet.value.$el))
            if (!active) return
            preview.value.replaceChildren(canvas)
            card.value = canvas
        } catch (cause) {
            if (!active) return
            error.value = t(
                cause instanceof Error && cause.message === 'card-too-long'
                    ? 'fantasy.share.long'
                    : 'fantasy.share.failed',
            )
        }
    },
    { flush: 'post' },
)

async function exportCard(action: 'copy' | 'download') {
    const source = card.value
    if (!source || exporting.value) return
    exporting.value = action
    message.value = ''
    try {
        const file = png ?? (await encodeProfileCard(source))
        if (source !== card.value || !source.isConnected) return
        png = file
        if (action === 'copy') {
            await navigator.clipboard.write([new ClipboardItem({ 'image/png': file })])
            if (source === card.value) message.value = t('fantasy.share.copied')
        } else {
            const link = document.createElement('a')
            link.href = URL.createObjectURL(file)
            link.download = 'aye-character.png'
            link.click()
            setTimeout(() => URL.revokeObjectURL(link.href), 1000)
            message.value = t('fantasy.share.downloaded')
        }
    } catch {
        if (source === card.value)
            message.value = t(png && action === 'copy' ? 'fantasy.share.denied' : 'fantasy.share.failed')
    } finally {
        exporting.value = undefined
    }
}
</script>

<template>
    <Dialog
        class="share"
        v-model:open="open"
        :title="t('fantasy.share.title')"
        :description="t('fantasy.share.note')"
        :dismissible="!exporting"
        size="lg"
    >
        <SurfacePanel
            ref="sheet"
            v-show="card"
            variant="raised"
            class="preview"
            :class="{ zoom }"
            :aria-busy="!card && !error"
            role="img"
            :aria-label="t('fantasy.share.preview')"
        >
            <div ref="preview" />
        </SurfacePanel>
        <div v-if="error" role="alert">
            {{ error }} <Button size="sm" @click="retry++">{{ t('common.retry') }}</Button>
        </div>
        <span v-else-if="!card" role="status">{{ t('fantasy.share.rendering') }}</span>
        <template #footer>
            <div class="controls">
                <Checkbox
                    v-model="server"
                    :disabled="!!exporting || !draft.server"
                    :label="t('fantasy.share.server')"
                />
                <span v-if="message" role="status">{{ message }}</span>
                <Button variant="ghost" :disabled="!card" @click="zoom = !zoom">{{
                    t(zoom ? 'fantasy.share.fit' : 'fantasy.share.zoom')
                }}</Button>
                <Button
                    :disabled="!card || exporting === 'copy'"
                    :loading="exporting === 'download'"
                    @click="exportCard('download')"
                    >{{ t('fantasy.share.download') }}</Button
                >
                <Button
                    v-if="canCopy"
                    variant="primary"
                    :disabled="!card || exporting === 'download'"
                    :loading="exporting === 'copy'"
                    @click="exportCard('copy')"
                    >{{ t('fantasy.share.copy') }}</Button
                >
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
.controls > :first-child {
    margin-inline-end: auto;
}
.controls [role='status'] {
    flex: 1 1 0;
    text-align: end;
}
[role='status'] {
    min-inline-size: 0;
    font-size: var(--zj-text-control, 13px);
    color: var(--zj-muted);
}
</style>
