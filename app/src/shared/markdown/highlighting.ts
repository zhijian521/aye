import { LanguageDescription, LanguageSupport, StreamLanguage } from '@codemirror/language'
import type { Language } from '@codemirror/language'
import { highlightCode, tagHighlighter, tags } from '@lezer/highlight'

const languages = [
    {
        name: 'JavaScript',
        alias: ['js'],
        load: async () => new LanguageSupport((await import('@codemirror/lang-javascript')).javascriptLanguage),
    },
    { name: 'JSX', load: async () => new LanguageSupport((await import('@codemirror/lang-javascript')).jsxLanguage) },
    {
        name: 'TypeScript',
        alias: ['ts'],
        load: async () => new LanguageSupport((await import('@codemirror/lang-javascript')).typescriptLanguage),
    },
    { name: 'TSX', load: async () => new LanguageSupport((await import('@codemirror/lang-javascript')).tsxLanguage) },
    { name: 'JSON', load: async () => new LanguageSupport((await import('@codemirror/lang-json')).jsonLanguage) },
    { name: 'HTML', load: async () => new LanguageSupport((await import('@codemirror/lang-html')).htmlLanguage) },
    { name: 'CSS', load: async () => new LanguageSupport((await import('@codemirror/lang-css')).cssLanguage) },
    {
        name: 'Shell',
        alias: ['sh', 'bash', 'zsh'],
        load: async () => {
            const { shell } = await import('@codemirror/legacy-modes/mode/shell')
            return new LanguageSupport(StreamLanguage.define(shell))
        },
    },
    {
        name: 'Python',
        alias: ['py'],
        load: async () => new LanguageSupport((await import('@codemirror/lang-python')).pythonLanguage),
    },
].map((spec) => LanguageDescription.of(spec))

export function codeLanguage(info: string) {
    const name = info.trim().split(/\s+/, 1)[0].toLowerCase()
    const plainText = !name || ['txt', 'text', 'plain', 'plaintext'].includes(name)
    return { name, plainText, language: LanguageDescription.matchLanguageName(languages, name, false) }
}

export const codeHighlighting = tagHighlighter([
    { tag: [tags.keyword, tags.bool, tags.null], class: 'md-keyword' },
    { tag: [tags.string, tags.regexp, tags.color], class: 'md-string' },
    { tag: [tags.number, tags.unit], class: 'md-number' },
    { tag: tags.comment, class: 'md-comment' },
    { tag: [tags.tagName, tags.attributeName, tags.propertyName, tags.typeName], class: 'md-name' },
])

export const sourceHighlighting = tagHighlighter([
    {
        tag: [tags.heading, tags.quote, tags.list, tags.processingInstruction, tags.contentSeparator],
        class: 'md-marker',
    },
    { tag: tags.link, class: 'md-link' },
])

export function highlightCodeElement(element: HTMLElement, language: Language) {
    const source = element.textContent
    const document = element.ownerDocument
    const fragment = document.createDocumentFragment()
    highlightCode(
        source,
        language.parser.parse(source),
        codeHighlighting,
        (text, style) => {
            if (!style) {
                fragment.append(text)
                return
            }
            const span = document.createElement('span')
            span.className = style
            span.textContent = text
            fragment.append(span)
        },
        () => fragment.append('\n'),
    )
    element.replaceChildren(fragment)
}
