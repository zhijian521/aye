<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'

import { t } from '../../../localization'
import { Kbd } from '../../../ui'
import { UploadIcon } from '../../../ui/icons'
import { maxScreenshotBytes } from './use-screenshot-ocr'

const props = defineProps<{ file: File | null; disabled: boolean }>()
const emit = defineEmits<{ choose: [file: File] }>()
const picker = useTemplateRef<HTMLInputElement>('picker')
const preview = ref('')

// WebView 的图片策略允许 data:。替换或关闭时停止读取旧图，不持久化原图。
watch(
    () => props.file,
    (file, _, cleanup) => {
        preview.value = ''
        if (!file || file.size > maxScreenshotBytes || !['image/png', 'image/jpeg'].includes(file.type)) return
        const reader = new FileReader()
        reader.onload = () => {
            preview.value = String(reader.result)
        }
        reader.readAsDataURL(file)
        cleanup(() => reader.abort())
    },
    { immediate: true },
)

function pick() {
    const input = picker.value
    if (!input) return
    const file = input.files?.[0]
    input.value = ''
    if (file && !props.disabled) emit('choose', file)
}

function paste(event: ClipboardEvent) {
    if (props.disabled || event.defaultPrevented || !event.clipboardData) return
    const dialog = picker.value?.closest('dialog[open]')
    if (!dialog || !(event.target instanceof Node)) return
    // 切换分区时焦点可能临时回到 body，仍允许在当前弹窗连续粘贴。
    if (event.target === document.body) {
        if (document.querySelectorAll('dialog:modal').length !== 1 || !dialog.matches(':modal')) return
    } else if (!(event.target instanceof Element) || event.target.closest('dialog[open]') !== dialog) return
    const image = Array.from(event.clipboardData.files).find((file) => file.type.startsWith('image/'))
    if (!image) return
    event.preventDefault()
    emit('choose', image)
}

onMounted(() => document.addEventListener('paste', paste))
onBeforeUnmount(() => document.removeEventListener('paste', paste))
</script>

<template>
    <div class="screenshot-input">
        <input ref="picker" hidden type="file" accept="image/png,image/jpeg" :disabled="disabled" @change="pick" />
        <button
            type="button"
            class="paste-area"
            :disabled="disabled"
            :title="t('fantasy.metrics.file')"
            :aria-label="t(file ? 'fantasy.metrics.replace' : 'fantasy.metrics.pick')"
            @click="picker?.click()"
        >
            <img v-if="preview" :src="preview" :alt="t('fantasy.metrics.preview')" />
            <span v-else-if="file">{{ file.name }}</span>
            <template v-else>
                <span class="shortcut"><Kbd>Ctrl</Kbd> + <Kbd>V</Kbd> {{ t('fantasy.metrics.paste') }}</span>
                <slot />
                <span class="pick"
                    ><UploadIcon class="zj-icon" aria-hidden="true" />{{ t('fantasy.metrics.pick') }}</span
                >
            </template>
        </button>
    </div>
</template>

<style scoped>
.screenshot-input {
    min-inline-size: 0;
}
.paste-area {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
    gap: 10px 22px;
    inline-size: 100%;
    min-block-size: 78px;
    padding: 10px;
    border: 0;
    border-radius: var(--zj-radius);
    color: var(--zj-ink);
    font: inherit;
    background: var(--zj-control-track);
    box-shadow: var(--zj-inset-shadow);
    overflow-wrap: anywhere;
    cursor: pointer;
}
.paste-area:hover:not(:disabled) {
    background: var(--zj-menu-hover);
}
.paste-area:focus-visible {
    outline: 2px solid var(--zj-focus);
    outline-offset: 2px;
}
.shortcut,
.pick {
    display: inline-flex;
    align-items: center;
    gap: 6px;
}
.pick {
    font-size: var(--zj-text-caption, 12px);
    color: var(--zj-ui-muted);
}
.paste-area img {
    display: block;
    max-inline-size: 100%;
    max-block-size: 220px;
    border-radius: var(--zj-control-radius-inner);
}
</style>
