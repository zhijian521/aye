import { t } from '../../localization'
import { syntaxTree } from '@codemirror/language'
import { StateEffect, StateField } from '@codemirror/state'
import type { EditorState, Range } from '@codemirror/state'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import type { DecorationSet } from '@codemirror/view'

import { codeLanguage } from '../../shared/markdown/highlighting'
import { renderMarkdown } from '../../shared/markdown/render'
import { maxBodyBytes } from './notes-data'

const hidden = Decoration.replace({})
const marks: Readonly<Record<string, Decoration>> = {
    StrongEmphasis: Decoration.mark({ tagName: 'strong', class: 'cm-markdown-strong' }),
    Emphasis: Decoration.mark({ tagName: 'em' }),
    Strikethrough: Decoration.mark({ tagName: 'del' }),
    InlineCode: Decoration.mark({ tagName: 'code', class: 'cm-markdown-inline-code' }),
    Link: Decoration.mark({ class: 'md-link' }),
    Autolink: Decoration.mark({ class: 'md-link' }),
}
const headingLines = Array.from({ length: 6 }, (_, index) =>
    Decoration.line({
        class: `cm-markdown-heading cm-markdown-heading-${index + 1}`,
        attributes: { role: 'heading', 'aria-level': String(index + 1) },
    }),
)
const quoteLine = Decoration.line({ class: 'cm-markdown-quote' })
const quoteStart = Decoration.line({ class: 'cm-quote-start' })
const quoteEnd = Decoration.line({ class: 'cm-quote-end' })
const codeLine = Decoration.line({ class: 'cm-markdown-code' })
const plainTextLine = Decoration.line({ class: 'cm-markdown-code md-plain-text' })
const fenceLine = Decoration.line({ class: 'cm-markdown-fence' })
const codeStart = Decoration.line({ class: 'cm-markdown-code-start' })
const codeEnd = Decoration.line({ class: 'cm-markdown-code-end' })

class TextMarker extends WidgetType {
    constructor(
        private text: string,
        private className = 'md-marker',
    ) {
        super()
    }

    eq(other: TextMarker) {
        return other.text === this.text && other.className === this.className
    }

    toDOM() {
        const span = document.createElement('span')
        span.className = this.className
        span.textContent = this.text
        return span
    }
}

class TaskMarker extends WidgetType {
    constructor(
        private checked: boolean,
        private label: string,
    ) {
        super()
    }

    eq(other: TaskMarker) {
        return other.checked === this.checked && other.label === this.label
    }

    toDOM() {
        const marker = document.createElement('span')
        marker.className = this.checked ? 'md-task-marker is-checked' : 'md-task-marker'
        marker.setAttribute('role', 'img')
        marker.setAttribute('aria-label', this.label)
        return marker
    }
}

const bullet = Decoration.replace({ widget: new TextMarker('•', 'md-marker md-bullet') })
const divider = Decoration.line({ class: 'cm-markdown-divider' })
const imageMarker = () => Decoration.replace({ widget: new TextMarker(`${t('notes.imageLabel')} · `) })
export const refreshMarkdownLanguage = StateEffect.define<null>()
const focusChanged = StateEffect.define<boolean>()
export const showMarkdownSource = StateEffect.define<boolean>()

class TablePreview extends WidgetType {
    constructor(
        private from: number,
        private source: string,
        private editLabel: string,
    ) {
        super()
    }

    eq(other: TablePreview) {
        return other.from === this.from && other.source === this.source && other.editLabel === this.editLabel
    }

    toDOM(view: EditorView) {
        const wrapper = document.createElement('div')
        wrapper.className = 'cm-markdown-table'
        const rendered = renderMarkdown(this.source, {
            imageLabel: (description) =>
                description ? t('markdown.imageDescription', { description }) : t('markdown.imagePlaceholder'),
            tableLabel: t('markdown.table'),
        })
        const preview = new DOMParser().parseFromString(rendered, 'text/html')
        const table = preview.querySelector('.md-table-scroll')
        if (table) {
            for (const link of table.querySelectorAll('a')) link.removeAttribute('href')
            wrapper.append(table)
        } else wrapper.textContent = this.source
        const edit = document.createElement('button')
        edit.type = 'button'
        edit.className = 'cm-markdown-table-edit'
        edit.textContent = this.editLabel
        edit.addEventListener('click', () => {
            view.focus()
            view.dispatch({ selection: { anchor: this.from }, effects: focusChanged.of(true), scrollIntoView: true })
        })
        wrapper.append(edit)
        return wrapper
    }
}

function decorations(state: EditorState, focused: boolean): DecorationSet {
    const { doc, selection } = state
    if (doc.length > maxBodyBytes) return Decoration.none
    const ranges: Range<Decoration>[] = []
    const styledLines = new Set<string>()
    const activeLines = focused
        ? selection.ranges.map((range) => ({
              from: doc.lineAt(range.from).from,
              to: doc.lineAt(range.to).to,
          }))
        : []
    const isEditing = (from: number, to: number) => activeLines.some((line) => line.from <= to && line.to >= from)
    function styleLines(kind: string, decoration: Decoration, from: number, to: number) {
        const last = doc.lineAt(to).number
        for (let number = doc.lineAt(from).number; number <= last; number++) {
            const key = `${kind}:${number}`
            if (styledLines.has(key)) continue
            styledLines.add(key)
            ranges.push(decoration.range(doc.line(number).from))
        }
    }
    function hidePrefix(from: number, to: number) {
        const spaces = doc.sliceString(to, doc.lineAt(to).to).match(/^[\t ]+/)?.[0].length ?? 0
        ranges.push(hidden.range(from, to + spaces))
    }

    syntaxTree(state).iterate({
        enter({ name, from, to, node }) {
            if (to <= from) return
            const heading = /^(?:ATX|Setext)Heading([1-6])$/.exec(name)
            if (heading) styleLines('heading', headingLines[Number(heading[1]) - 1], from, from)
            if (name === 'Blockquote') {
                styleLines('quote', quoteLine, from, to)
                if (node.parent?.name !== 'Blockquote') {
                    styleLines('quote-start', quoteStart, from, from)
                    styleLines('quote-end', quoteEnd, to, to)
                }
            }
            if (name === 'FencedCode' || name === 'CodeBlock') {
                const info = node.getChild('CodeInfo')
                const { plainText } = codeLanguage(info ? doc.sliceString(info.from, info.to) : '')
                styleLines('code', plainText ? plainTextLine : codeLine, from, to)
                styleLines('code-start', codeStart, from, from)
                styleLines('code-end', codeEnd, to, to)
            }
            if (name === 'CodeMark' && node.parent?.name === 'FencedCode') styleLines('fence', fenceLine, from, to)
            const mark = marks[name]
            if (mark) ranges.push(mark.range(from, to))
            if (isEditing(from, to)) return

            if (name === 'HorizontalRule' && doc.lineAt(from).from === from) {
                styleLines('divider', divider, from, from)
                ranges.push(hidden.range(from, to))
            }

            if (name === 'Table' && doc.lineAt(from).from === from && doc.lineAt(to).to === to) {
                ranges.push(
                    Decoration.replace({
                        block: true,
                        widget: new TablePreview(from, doc.sliceString(from, to), t('notes.editTable')),
                    }).range(from, to),
                )
                return false
            }
            if (name === 'Link' || name === 'Image' || name === 'Autolink') {
                const [opening, closing] = node.getChildren('LinkMark')
                if (opening && closing && opening.from === from && doc.lineAt(from).number === doc.lineAt(to).number) {
                    ranges.push((name === 'Image' ? imageMarker() : hidden).range(opening.from, opening.to))
                    ranges.push(hidden.range(closing.from, to))
                }
            }
            if (name === 'EmphasisMark' || name === 'StrikethroughMark' || name === 'CodeMark') {
                ranges.push(hidden.range(from, to))
            }
            if (name === 'HeaderMark') {
                if (from === doc.lineAt(from).from) hidePrefix(from, to)
                else ranges.push(hidden.range(from, to))
            }
            if (name === 'QuoteMark') hidePrefix(from, to)
            if (name === 'ListMark' && node.parent?.parent?.name === 'BulletList') {
                const task = node.parent.getChild('Task')?.getChild('TaskMarker')
                if (task && doc.lineAt(task.from).number === doc.lineAt(from).number) {
                    const checked = doc.sliceString(task.from + 1, task.to - 1) !== ' '
                    const label = t(checked ? 'markdown.taskDone' : 'markdown.taskOpen')
                    ranges.push(Decoration.replace({ widget: new TaskMarker(checked, label) }).range(from, task.to))
                } else ranges.push(bullet.range(from, to))
            }
        },
    })
    return Decoration.set(ranges, true)
}

const presentation = StateField.define<{ focused: boolean; source: boolean; decorations: DecorationSet }>({
    create: (state) => ({ focused: false, source: false, decorations: decorations(state, false) }),
    update(value, transaction) {
        let { focused, source } = value
        for (const effect of transaction.effects) {
            if (effect.is(focusChanged)) focused = effect.value
            if (effect.is(showMarkdownSource)) source = effect.value
        }
        if (source) return { focused, source, decorations: Decoration.none }
        const { startState, state } = transaction
        if (
            value.source ||
            value.focused !== focused ||
            transaction.docChanged ||
            transaction.effects.some((effect) => effect.is(refreshMarkdownLanguage)) ||
            transaction.selection ||
            syntaxTree(state) !== syntaxTree(startState)
        ) {
            return { focused, source, decorations: decorations(state, focused) }
        }
        return value
    },
    provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
})

export const liveMarkdown = [presentation, EditorView.focusChangeEffect.of((_, focused) => focusChanged.of(focused))]
