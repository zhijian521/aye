<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, shallowRef, useTemplateRef } from 'vue'
import type { ChatAttachment } from '../../contracts/agent-chat'
import type { PetAction, PetDrop } from '../../contracts/pet'
import { t } from '../../localization'
import { Button, Dialog, InlineNotice, TextareaField, TextField } from '../../ui'
import { linkPetKeys } from './pet-behavior'

const props = defineProps<{
    listen: (receive: (action: PetAction) => void) => Promise<() => void>
    actions: {
        note: (title: string, body: string) => Promise<void>
        todo: (title?: string) => Promise<boolean>
        search: () => Promise<void>
        chat: (text?: string, attachment?: ChatAttachment) => boolean
        reminder: () => void
        settings: () => Promise<void>
    }
}>()

const open = ref(false)
const writing = ref(false)
const busy = ref(false)
const error = ref('')
const drop = shallowRef<PetDrop>()
const file = computed(() => (drop.value?.kind === 'file' ? drop.value.file : undefined))
const text = computed(() =>
    drop.value?.kind === 'plain' ? drop.value.text : file.value?.kind === 'text' ? file.value.data : '',
)
const todoTitle = computed(() => {
    const value = text.value.trim()
    return value.length <= 80 && !/[\r\n]/.test(value) ? value : ''
})
const canDraft = computed(() => !!file.value || (text.value.length > 0 && text.value.length <= 16000))
const image = useTemplateRef<HTMLImageElement>('image')
const noteForm = useTemplateRef<HTMLFormElement>('noteForm')
const title = ref('')
const body = ref('')
let disposed = false

function clear() {
    open.value = writing.value = false
    drop.value = undefined
    error.value = title.value = body.value = ''
}

function writeNote() {
    title.value = file.value?.name.slice(0, 80).replace(/[\uD800-\uDBFF]$/, '') ?? ''
    body.value = text.value
    writing.value = open.value = true
    error.value = ''
    void nextTick(() => noteForm.value?.querySelector('textarea')?.focus())
}

async function saveNote() {
    if (busy.value || (!title.value.trim() && !body.value.trim())) return
    busy.value = true
    try {
        await props.actions.note(title.value.trim() || t('notes.untitled'), body.value)
        clear()
    } catch {
        error.value = t('settings.pet.saveFailed')
    } finally {
        busy.value = false
    }
}

function fail(message: string) {
    error.value = message
    open.value = true
}

function chat() {
    if (props.actions.chat(file.value ? '' : text.value, file.value)) clear()
    else fail(t('home.draftBusy'))
}

async function todo() {
    if (busy.value) return
    busy.value = true
    try {
        if (await props.actions.todo(todoTitle.value || undefined).catch(() => false)) clear()
        else fail(t('settings.pet.todoFailed'))
    } finally {
        busy.value = false
    }
}

async function copyImage() {
    const source = image.value
    if (!source || busy.value) return
    busy.value = true
    try {
        await source.decode()
        const canvas = document.createElement('canvas')
        canvas.width = source.naturalWidth
        canvas.height = source.naturalHeight
        canvas.getContext('2d')!.drawImage(source, 0, 0)
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
        if (!blob || disposed) throw new Error()
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
        clear()
    } catch {
        fail(t('settings.pet.copyFailed'))
    } finally {
        busy.value = false
    }
}

function receive(action: PetAction) {
    // Never displace an editor, confirmation or an unfinished preview.
    if (disposed || busy.value || open.value || document.querySelector('dialog:modal')) return
    clear()
    if (typeof action !== 'string') {
        drop.value = action
        if (action.kind === 'error') error.value = t(`settings.pet.${action.reason}`)
        open.value = true
        return
    }
    switch (action) {
        case 'note':
            writeNote()
            break
        case 'todo':
            void todo()
            break
        case 'chat':
            chat()
            break
        case 'search':
            void props.actions.search()
            break
        case 'settings':
            void props.actions.settings()
            break
        case 'reminder':
            props.actions.reminder()
            break
    }
}

const stopKeys = linkPetKeys()
const subscription = props.listen(receive).catch(() => {
    if (!disposed) fail(t('settings.pet.failed'))
})
onUnmounted(() => {
    stopKeys?.()
    disposed = true
    void subscription.then((stop) => stop?.())
})
</script>

<template>
    <Dialog
        v-model:open="open"
        :close-label="t('common.closeDialog')"
        :dismissible="!busy"
        :title="t(writing ? 'settings.pet.note' : drop ? 'settings.pet.preview' : 'settings.pet.title')"
        :description="writing ? t('settings.pet.noteHint') : text || file ? t('settings.pet.previewHint') : undefined"
        @closed="!open && clear()"
    >
        <form v-if="writing" ref="noteForm" class="pet-note" @submit.prevent="saveNote">
            <TextField
                v-model="title"
                :label="t('notes.name')"
                :placeholder="t('notes.untitled')"
                maxlength="80"
                :readonly="busy"
            />
            <TextareaField v-model="body" :label="t('notes.body')" :rows="7" autofocus :readonly="busy" />
            <div class="pet-actions">
                <Button size="sm" :disabled="busy" @click="clear">{{ t('common.cancel') }}</Button>
                <Button
                    size="sm"
                    type="submit"
                    variant="primary"
                    :loading="busy"
                    :disabled="!title.trim() && !body.trim()"
                    >{{ t('common.save') }}</Button
                >
            </div>
        </form>
        <template v-else>
            <p v-if="file" class="pet-filename">{{ file.name }}</p>
            <img v-if="file?.kind === 'image'" ref="image" class="pet-preview" :src="file.data" :alt="file.name" />
            <pre v-else-if="text" class="pet-preview" tabindex="0">{{ text }}</pre>
        </template>
        <InlineNotice v-if="error" role="alert" tone="warning">{{ error }}</InlineNotice>
        <template v-if="!writing" #footer>
            <div class="pet-actions">
                <Button size="sm" :disabled="busy" @click="clear">{{
                    t(text || file ? 'common.cancel' : 'common.close')
                }}</Button>
                <Button v-if="file?.kind === 'image'" size="sm" :disabled="busy" @click="copyImage">{{
                    t('settings.pet.copy')
                }}</Button>
                <Button v-if="todoTitle" size="sm" :disabled="busy" @click="todo">{{ t('settings.pet.todo') }}</Button>
                <Button v-if="text" size="sm" :disabled="busy" @click="writeNote">{{ t('settings.pet.note') }}</Button>
                <Button v-if="canDraft" variant="primary" size="sm" :disabled="busy" @click="chat">{{
                    t('settings.pet.toDraft')
                }}</Button>
            </div>
        </template>
    </Dialog>
</template>

<style scoped>
.pet-note {
    display: grid;
    gap: var(--zj-space-md);
}
.pet-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--zj-space-sm);
}
.pet-filename {
    margin: 0 0 var(--zj-space-sm);
    overflow-wrap: anywhere;
}
.pet-preview {
    display: block;
    box-sizing: border-box;
    margin: 0;
    inline-size: 100%;
    max-block-size: 40vh;
    overflow: auto;
    object-fit: contain;
    background: var(--zj-search-inset);
    border-radius: var(--zj-radius);
}
pre.pet-preview {
    padding: var(--zj-space-md);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font: inherit;
}
</style>
