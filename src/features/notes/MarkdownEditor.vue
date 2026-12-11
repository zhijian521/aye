<script setup lang="ts">
import { activeLocale, t } from '../../localization'
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { markdownKeymap, markdownLanguage, pasteURLAsLink } from '@codemirror/lang-markdown'
import { search, searchKeymap } from '@codemirror/search'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, drawSelection, highlightActiveLine, keymap, lineNumbers, placeholder } from '@codemirror/view'

import { editorPhrases } from './editor-phrases'
import { liveMarkdown, refreshMarkdownLanguage, showMarkdownSource } from './live-markdown'

const props = defineProps<{ source: string; sourceMode: boolean }>()
const emit = defineEmits<{ change: [source: string] }>()
const host = useTemplateRef<HTMLElement>('host')
let editor: EditorView | undefined
const sourceExtensions = new Compartment()
const languageExtensions = new Compartment()
function editorLanguage() {
  return [EditorState.phrases.of(editorPhrases()), placeholder(t('notes.placeholder')), EditorView.contentAttributes.of({ 'aria-label': t('notes.body'), spellcheck: 'false' })]
}

const extensions = [
  history(), search(), keymap.of([...searchKeymap, ...historyKeymap, ...markdownKeymap, ...defaultKeymap]), markdownLanguage, pasteURLAsLink,
  liveMarkdown, drawSelection(), EditorView.lineWrapping,
  EditorView.theme({
    '&': { color: 'var(--zj-ink)' },
    '.cm-content, .cm-gutters': { fontFamily: 'var(--zj-font)', fontSize: '15px', lineHeight: '1.75', fontWeight: '400' },
    '.cm-scroller': { fontFamily: 'var(--zj-font)' },
    '.cm-gutters': { border: 'none', background: 'var(--zj-control-track)', color: 'var(--zj-muted)' },
    '.cm-activeLine': { background: 'var(--zj-control-track)' },
    '&.cm-focused': { outline: 'none' },
  }),
  EditorView.updateListener.of(update => { if (update.docChanged) emit('change', update.state.doc.toString()) }),
]

function sourceAppearance(enabled: boolean) {
  return enabled ? [lineNumbers(), highlightActiveLine(), syntaxHighlighting(defaultHighlightStyle)] : []
}

function createState(doc: string) {
  const state = EditorState.create({ doc, extensions: [...extensions, languageExtensions.of(editorLanguage()), sourceExtensions.of(sourceAppearance(props.sourceMode))] })
  return props.sourceMode ? state.update({ effects: showMarkdownSource.of(true) }).state : state
}

onMounted(() => {
  if (host.value) editor = new EditorView({ parent: host.value, state: createState(props.source) })
})
watch(() => props.source, source => {
  if (!editor || editor.state.doc.toString() === source) return
  // 云端版本或显式恢复的草稿重新开始撤销历史。
  editor.setState(createState(source))
})
watch(() => props.sourceMode, enabled => {
  editor?.dispatch({ effects: [showMarkdownSource.of(enabled), sourceExtensions.reconfigure(sourceAppearance(enabled))] })
})
watch(activeLocale, () => {
  if (!editor) return
  // CodeMirror rebuilds the search panel when phrases change. Restore the same control and caret.
  const focused = editor.root.activeElement
  const control = focused instanceof HTMLElement && editor.dom.contains(focused) && focused.closest('.cm-search')
    ? focused.getAttribute('name') : null
  const start = focused instanceof HTMLInputElement ? focused.selectionStart : null
  const end = focused instanceof HTMLInputElement ? focused.selectionEnd : null
  editor.dispatch({ effects: [languageExtensions.reconfigure(editorLanguage()), refreshMarkdownLanguage.of(null)] })
  if (!control) return
  // The Replace input and button share the same name.
  const next = [...editor.dom.querySelectorAll<HTMLElement>('.cm-search [name]')]
    .find(element => element.tagName === focused?.tagName && element.getAttribute('name') === control)
  next?.focus({ preventScroll: true })
  if (next instanceof HTMLInputElement && start !== null && end !== null) next.setSelectionRange(start, end)
})
onBeforeUnmount(() => editor?.destroy())
defineExpose({ focus: () => editor?.focus() })
</script>

<template><div ref="host" class="markdown-editor" :class="{ 'is-source': sourceMode }" /></template>

<style scoped>
.markdown-editor { display: grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr); min-width: 0; min-height: 0; }
.markdown-editor :deep(.cm-scroller) { overflow: auto; }
@media (forced-colors: active) {
  .markdown-editor:has(.cm-content:focus) { border-inline-start: 2px solid Highlight; }
}
.markdown-editor :deep(.cm-content) {
  flex: 1 1 auto;
  min-inline-size: 0;
  padding: var(--notes-paper-padding);
}
.markdown-editor.is-source :deep(.cm-content) { padding-inline: 12px; font-family: ui-monospace, var(--zj-font); }
.markdown-editor :deep(.cm-line) { padding-inline: 0; }
.markdown-editor :deep(.cm-markdown-heading) { line-height: 1.4; padding-block: .24em; }
.markdown-editor :deep(.cm-markdown-heading-1) { font-size: 25px; }
.markdown-editor :deep(.cm-markdown-heading-2) { font-size: 21px; }
.markdown-editor :deep(.cm-markdown-heading-3) { font-size: 18px; }
.markdown-editor :deep(.cm-markdown-heading-4),
.markdown-editor :deep(.cm-markdown-heading-5),
.markdown-editor :deep(.cm-markdown-heading-6) { font-size: 16px; }
.markdown-editor :deep(.cm-markdown-strong) { text-decoration: underline; text-decoration-color: var(--zj-focus); text-underline-offset: 3px; }
.markdown-editor :deep(.cm-markdown-link) { color: var(--zj-focus); text-decoration: underline; text-underline-offset: 3px; }
.markdown-editor :deep(.cm-markdown-marker) { color: var(--zj-muted); }
.markdown-editor :deep(.cm-markdown-quote) { border-inline-start: 3px solid var(--zj-border); padding-inline-start: 10px; }
.markdown-editor :deep(.cm-markdown-inline-code), .markdown-editor :deep(.cm-markdown-code), .markdown-editor :deep(.cm-markdown-fence) {
  background: var(--zj-control-track);
  font-family: ui-monospace, var(--zj-font);
}
.markdown-editor :deep(.cm-markdown-code), .markdown-editor :deep(.cm-markdown-fence) { padding-inline: 8px; }
.markdown-editor :deep(.cm-markdown-fence) { color: var(--zj-muted); font-size: 12px; }
.markdown-editor :deep(.cm-markdown-inline-code) { border-radius: 3px; }
.markdown-editor :deep(.cm-markdown-table) { display: grid; gap: 4px; overflow: auto; white-space: normal; padding-block: 4px; }
.markdown-editor :deep(.cm-markdown-table table) { inline-size: max-content; max-inline-size: 100%; border-collapse: collapse; }
.markdown-editor :deep(.cm-markdown-table :is(th, td)) { padding: 5px 10px; border: 1px solid var(--notes-paper-rule); overflow-wrap: anywhere; }
.markdown-editor :deep(.cm-markdown-table th) { background: var(--zj-control-track); }
.markdown-editor :deep(.cm-markdown-table-edit) {
  justify-self: start;
  padding: 2px 4px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--zj-muted);
  font: inherit;
  font-size: 12px;
}
.markdown-editor :deep(.cm-markdown-table-edit:hover) { background: var(--zj-control-track); }
</style>
