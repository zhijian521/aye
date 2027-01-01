<script setup lang="ts">
import { activeLocale, t } from '../../localization'
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { syntaxHighlighting } from '@codemirror/language'
import { markdown, markdownKeymap, markdownLanguage, pasteURLAsLink } from '@codemirror/lang-markdown'
import { search, searchKeymap } from '@codemirror/search'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, drawSelection, highlightActiveLine, keymap, lineNumbers, placeholder } from '@codemirror/view'

import { codeHighlighting, codeLanguage, sourceHighlighting } from '../../shared/markdown/highlighting'
import '../../shared/markdown/markdown.css'
import { editorPhrases } from './editor-phrases'
import type { NoteEditorPosition } from './notes-workspace'
import { liveMarkdown, refreshMarkdownLanguage, showMarkdownSource } from './live-markdown'

const props = defineProps<{ source: string; sourceMode: boolean; initialPosition?: NoteEditorPosition }>()
const emit = defineEmits<{ change: [source: string] }>()
const host = useTemplateRef<HTMLElement>('host')
let editor: EditorView | undefined
const sourceExtensions = new Compartment()
const languageExtensions = new Compartment()
function editorLanguage() {
    return [
        EditorState.phrases.of(editorPhrases()),
        placeholder(t('notes.placeholder')),
        EditorView.contentAttributes.of({ 'aria-label': t('notes.body'), spellcheck: 'false' }),
    ]
}

const extensions = [
    history(),
    search(),
    keymap.of([...searchKeymap, ...historyKeymap, ...markdownKeymap, ...defaultKeymap]),
    pasteURLAsLink,
    markdown({
        base: markdownLanguage,
        codeLanguages: (info) => codeLanguage(info).language,
        addKeymap: false,
        completeHTMLTags: false,
        pasteURLAsLink: false,
    }),
    syntaxHighlighting(codeHighlighting),
    liveMarkdown,
    drawSelection(),
    EditorView.lineWrapping,
    EditorView.theme({
        '&': { color: 'var(--md-ink)' },
        '.cm-content, .cm-gutters': {
            fontFamily: 'var(--md-font)',
            fontSize: 'var(--md-text)',
            lineHeight: 'var(--md-leading)',
            fontWeight: '400',
        },
        '.cm-scroller': { fontFamily: 'var(--md-font)' },
        '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--md-ink)' },
        '.cm-selectionBackground': { backgroundColor: 'color-mix(in srgb, var(--md-ink) 14%, var(--zj-surface))' },
        '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': {
            backgroundColor: 'var(--md-selection)',
        },
        '.cm-gutters': { border: 'none', background: 'var(--md-surface)', color: 'var(--md-muted)' },
        '.cm-activeLine': { background: 'var(--md-surface)' },
        '&.cm-focused': { outline: 'none' },
    }),
    EditorView.updateListener.of((update) => {
        if (update.docChanged) emit('change', update.state.doc.toString())
    }),
]

function sourceAppearance(enabled: boolean) {
    return enabled ? [lineNumbers(), highlightActiveLine(), syntaxHighlighting(sourceHighlighting)] : []
}

function createState(doc: string, selection?: NoteEditorPosition['selection']) {
    const state = EditorState.create({
        doc,
        selection,
        extensions: [
            ...extensions,
            languageExtensions.of(editorLanguage()),
            sourceExtensions.of(sourceAppearance(props.sourceMode)),
        ],
    })
    return props.sourceMode ? state.update({ effects: showMarkdownSource.of(true) }).state : state
}

onMounted(() => {
    if (!host.value) return
    const position = props.initialPosition
    editor = new EditorView({
        parent: host.value,
        state: createState(props.source, position?.selection),
        scrollTo: position?.scroll,
    })
})
watch(
    () => props.source,
    (source) => {
        if (!editor || editor.state.doc.toString() === source) return
        // 云端版本或显式恢复的草稿重新开始撤销历史。
        editor.setState(createState(source))
    },
)
watch(
    () => props.sourceMode,
    (enabled) => {
        editor?.dispatch({
            effects: [showMarkdownSource.of(enabled), sourceExtensions.reconfigure(sourceAppearance(enabled))],
        })
    },
)
watch(activeLocale, () => {
    if (!editor) return
    // CodeMirror rebuilds the search panel when phrases change. Restore the same control and caret.
    const focused = editor.root.activeElement
    const control =
        focused instanceof HTMLElement && editor.dom.contains(focused) && focused.closest('.cm-search')
            ? focused.getAttribute('name')
            : null
    const start = focused instanceof HTMLInputElement ? focused.selectionStart : null
    const end = focused instanceof HTMLInputElement ? focused.selectionEnd : null
    editor.dispatch({ effects: [languageExtensions.reconfigure(editorLanguage()), refreshMarkdownLanguage.of(null)] })
    if (!control) return
    // The Replace input and button share the same name.
    const next = [...editor.dom.querySelectorAll<HTMLElement>('.cm-search [name]')].find(
        (element) => element.tagName === focused?.tagName && element.getAttribute('name') === control,
    )
    next?.focus({ preventScroll: true })
    if (next instanceof HTMLInputElement && start !== null && end !== null) next.setSelectionRange(start, end)
})
onBeforeUnmount(() => editor?.destroy())
function jump(line: number) {
    if (!editor || line < 1 || line > editor.state.doc.lines) return
    const anchor = editor.state.doc.line(line).from
    editor.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: 'start', yMargin: 16 }) })
    editor.focus()
}
function snapshot() {
    if (editor) return { selection: editor.state.selection, scroll: editor.scrollSnapshot() }
}
defineExpose({ focus: () => editor?.focus(), jump, snapshot })
</script>

<template><div ref="host" class="markdown-editor markdown-theme" :class="{ 'is-source': sourceMode }" /></template>

<style scoped>
.markdown-editor {
    display: grid;
    grid-template: minmax(0, 1fr) / minmax(0, 1fr);
    min-width: 0;
    min-height: 0;
}
.markdown-editor :deep(.cm-scroller) {
    overflow: auto;
}
@media (forced-colors: active) {
    .markdown-editor:has(.cm-content:focus) {
        border-inline-start: 2px solid Highlight;
    }
}
.markdown-editor :deep(.cm-content) {
    flex: 1 1 auto;
    max-inline-size: calc(var(--md-measure) + 2 * var(--notes-gutter));
    margin-inline: auto;
    min-inline-size: 0;
    padding: var(--notes-paper-padding);
}
.markdown-editor.is-source :deep(.cm-content) {
    max-inline-size: none;
    margin-inline: 0;
    padding-inline: 12px;
    font-family: var(--md-mono);
}
.markdown-editor :deep(:where(.cm-line)) {
    padding-inline: 0;
}
.markdown-editor:not(.is-source)
    :deep(.cm-line:has(> br:only-child):not(.cm-markdown-code, .cm-markdown-quote, :only-child)) {
    line-height: 1;
}
.markdown-editor :deep(.cm-markdown-code) {
    padding-inline: 16px;
    border-inline: 1px solid var(--md-rule);
    background: var(--md-code-surface);
    font: 400 var(--md-code-size) / var(--md-code-leading) var(--md-mono);
}
.markdown-editor :deep(.cm-markdown-code:is(.md-plain-text, .cm-markdown-fence)) {
    font-family: var(--md-font);
}
.markdown-editor :deep(.cm-markdown-fence) {
    color: var(--md-link);
}
.markdown-editor :deep(.cm-markdown-code-start) {
    padding-block-start: 9px;
    border-block-start: 1px solid var(--md-rule);
    border-start-start-radius: var(--md-radius);
    border-start-end-radius: var(--md-radius);
}
.markdown-editor :deep(.cm-markdown-fence.cm-markdown-code-start) {
    background: var(--md-tint);
    border-block-end: 1px solid var(--md-rule);
    padding-block: 6px;
}
.markdown-editor :deep(.cm-markdown-fence.cm-markdown-code-start + .cm-markdown-code) {
    padding-block-start: 8px;
}
.markdown-editor :deep(.cm-markdown-code-end) {
    border-block-end: 1px solid var(--md-rule);
    border-end-start-radius: var(--md-radius);
    border-end-end-radius: var(--md-radius);
}
.markdown-editor :deep(.cm-markdown-table) {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
    white-space: normal;
}
.markdown-editor :deep(.cm-markdown-table :is(th, td)) {
    overflow-wrap: anywhere;
}
.markdown-editor :deep(.cm-markdown-table-edit) {
    justify-self: end;
    padding: 2px 7px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--zj-ui-muted);
    font: inherit;
    font-size: var(--zj-text-caption, 12px);
    cursor: pointer;
}
.markdown-editor :deep(.cm-markdown-table-edit:hover) {
    background: var(--zj-control-track);
}
</style>
