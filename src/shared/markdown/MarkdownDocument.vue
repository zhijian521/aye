<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useTemplateRef, watch, watchPostEffect } from 'vue'

import { t } from '../../localization'
import { codeLanguage, highlightCodeElement } from './highlighting'
import { renderMarkdown } from './render'
import './markdown.css'

const props = defineProps<{ source: string; handleLinks?: boolean; taskLabels?: { done: string; open: string } }>()
const emit = defineEmits<{ openLink: [url: string] }>()
const content = useTemplateRef<HTMLElement>('content')
const status = ref('')
let copyButton: HTMLButtonElement | undefined
let feedbackTimer: ReturnType<typeof setTimeout> | undefined
let copyRequest = 0
const rendered = computed(() =>
    renderMarkdown(props.source, {
        imageLabel: (description) =>
            description ? t('markdown.imageDescription', { description }) : t('markdown.imagePlaceholder'),
        tableLabel: t('markdown.table'),
        taskLabels: props.taskLabels,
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
watchPostEffect((onCleanup) => {
    // Inline highlights leave the reading position and the copy controls intact.
    if (!rendered.value || !content.value) return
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
onBeforeUnmount(resetCopy)
</script>

<template>
    <article class="markdown-document markdown-theme" @click="activate">
        <div ref="content" class="md-content" v-html="rendered" />
        <span class="md-copy-status" role="status">{{ status }}</span>
    </article>
</template>
