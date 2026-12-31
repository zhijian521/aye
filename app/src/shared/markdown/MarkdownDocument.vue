<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'

import { t } from '../../localization'
import { codeLanguage, highlightCodeElement } from './highlighting'
import { updateMarkdown, type RenderOptions } from './render'
import './markdown.css'

const props = defineProps<{
    source: string
    streaming?: boolean
    handleLinks?: boolean
    taskLabels?: { done: string; open: string }
}>()
const emit = defineEmits<{ openLink: [url: string]; rendered: [] }>()
const content = useTemplateRef<HTMLElement>('content')
const status = ref('')
let copyButton: HTMLButtonElement | undefined
let feedbackTimer: ReturnType<typeof setTimeout> | undefined
let copyRequest = 0
// 首段立即排版，密集到达的增量合并渲染。结束时直接使用最终回执，不能让定时器覆盖它。
const preview = ref(props.streaming ? props.source : '')
let updatedAt = performance.now()
let pending: ReturnType<typeof setTimeout> | undefined
function flushPreview() {
    clearTimeout(pending)
    pending = undefined
    updatedAt = performance.now()
    preview.value = props.source
}
watch([() => props.source, () => props.streaming], ([source, streaming], [, wasStreaming]) => {
    if (!streaming) {
        clearTimeout(pending)
        pending = undefined
        preview.value = ''
        return
    }
    const delay = 64 - (performance.now() - updatedAt)
    if (!wasStreaming || !source || delay <= 0) flushPreview()
    else pending ??= setTimeout(flushPreview, delay)
})
const text = computed(() => (props.streaming ? preview.value : props.source))
const options = computed<RenderOptions>(() => ({
    imageLabel: (description) =>
        description ? t('markdown.imageDescription', { description }) : t('markdown.imagePlaceholder'),
    tableLabel: t('markdown.table'),
    taskLabels: props.taskLabels ?? { done: t('markdown.taskDone'), open: t('markdown.taskOpen') },
    code: {
        plainText: t('markdown.plainText'),
        copy: t('markdown.copyCode'),
        copied: t('markdown.copied'),
        copyFailed: t('markdown.copyFailed'),
    },
}))

function clearFeedback() {
    clearTimeout(feedbackTimer)
    copyButton?.removeAttribute('data-copy-result')
    copyButton = undefined
    status.value = ''
}

async function activate(event: MouseEvent) {
    if (!(event.target instanceof Element)) return
    const button = event.target.closest<HTMLButtonElement>('button[data-markdown-copy]')
    const code = button?.closest('.md-code-block')?.querySelector('pre > code')
    if (button && code) {
        const request = ++copyRequest
        clearFeedback()
        let result = 'copied'
        try {
            await navigator.clipboard.writeText(code.textContent)
        } catch {
            result = 'copyFailed'
        }
        if (request !== copyRequest || !button.isConnected) return
        copyButton = button
        button.dataset.copyResult = result
        status.value = t(result === 'copied' ? 'markdown.copied' : 'markdown.copyFailed')
        feedbackTimer = setTimeout(clearFeedback, 2400)
        return
    }
    const link = event.target.closest('a[href]')
    if (props.handleLinks && link instanceof HTMLAnchorElement) {
        event.preventDefault()
        emit('openLink', link.href)
    }
}

function resetCopy() {
    copyRequest++
    clearFeedback()
}

// 光标只加在末段，不写入 Markdown、代码复制和链接。
function markStreamEnd(end: HTMLElement) {
    while (
        end.lastElementChild instanceof HTMLElement &&
        end.lastElementChild.matches(
            'p,h1,h2,h3,h4,h5,h6,blockquote,ul,ol,li,.md-code-block,pre,.md-table-scroll,table,thead,tbody,tr,th,td',
        )
    ) {
        end = end.lastElementChild
    }
    if (end.matches('pre') && end.firstElementChild instanceof HTMLElement) end = end.firstElementChild
    end.classList.add('md-stream-end')
    return () => end.classList.remove('md-stream-end')
}

function highlight(root: HTMLElement) {
    let active = true
    for (const code of root.querySelectorAll<HTMLElement>('code[data-markdown-language]')) {
        const { language } = codeLanguage(code.getAttribute('data-markdown-language') ?? '')
        if (language?.support) highlightCodeElement(code, language.support.language)
        else if (language)
            void language.load().then(
                (support) => {
                    if (active && code.isConnected) highlightCodeElement(code, support.language)
                },
                () => {
                    // The already rendered code stays readable when its parser cannot load.
                },
            )
    }
    return () => {
        active = false
    }
}

let blocks: string[] | undefined
watch(
    [content, text, options, () => props.streaming],
    ([root, source, labels, streaming], _, onCleanup) => {
        if (!root) return
        resetCopy()
        // 最终回执仍与上一批比较一次，之后不再保留分块。
        if (streaming) blocks ??= []
        const next = updateMarkdown(root, source, labels, blocks)
        blocks = streaming ? next : undefined
        if (root.firstElementChild) onCleanup(streaming ? markStreamEnd(root) : highlight(root))
        emit('rendered')
    },
    { flush: 'post' },
)
onBeforeUnmount(() => {
    clearTimeout(pending)
    resetCopy()
})
</script>

<template>
    <article class="markdown-document markdown-theme" :class="{ 'is-streaming': streaming }" @click="activate">
        <div ref="content" class="md-content" />
        <span class="md-copy-status" role="status">{{ status }}</span>
    </article>
</template>
