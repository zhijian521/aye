<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useTemplateRef, watch, watchPostEffect } from 'vue'

import { t } from '../../localization'
import { codeLanguage, highlightCodeElement } from './highlighting'
import { renderMarkdown } from './render'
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
const rendered = computed(() =>
    renderMarkdown(props.streaming ? preview.value : props.source, {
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
    }),
)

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
watch(rendered, resetCopy)
watch(rendered, () => emit('rendered'), { flush: 'post' })
watchPostEffect((onCleanup) => {
    // Inline highlights leave the reading position and the copy controls intact.
    if (!rendered.value || !content.value) return
    if (props.streaming) {
        // 只标记最后一个内容块。光标由样式绘制，不进入 Markdown、代码复制和链接。
        let end = content.value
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
        onCleanup(() => end.classList.remove('md-stream-end'))
        return
    }
    let active = true
    onCleanup(() => {
        active = false
    })
    for (const code of content.value.querySelectorAll<HTMLElement>('code[data-markdown-language]')) {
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
})
onBeforeUnmount(() => {
    clearTimeout(pending)
    resetCopy()
})
</script>

<template>
    <article class="markdown-document markdown-theme" :class="{ 'is-streaming': streaming }" @click="activate">
        <div ref="content" class="md-content" v-html="rendered" />
        <span class="md-copy-status" role="status">{{ status }}</span>
    </article>
</template>
