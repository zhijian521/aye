import DOMPurify from 'dompurify'
import MarkdownIt from 'markdown-it'
import type { Env } from 'markdown-it'

import { codeLanguage } from './highlighting'

export type RenderOptions = {
    imageLabel?: (description: string) => string
    code?: { plainText: string; copy: string; copied: string; copyFailed: string }
    tableLabel?: string
    taskLabels?: { done: string; open: string }
}

interface RenderEnvironment extends Env {
    markdownOptions: RenderOptions
}

function renderOptions(env: Env | undefined) {
    return (env as RenderEnvironment | undefined)?.markdownOptions
}

// 阅读时保留编辑器和流式回复中的单换行，避免用 pre-line 重复显示 Markdown 硬换行。
const parser = new MarkdownIt({ html: false, linkify: false, breaks: true })
const escape = parser.utils.escapeHtml

parser.validateLink = (url) => {
    if (!/^https?:\/\//i.test(url)) return false
    const target = URL.parse(url)
    return !!target?.hostname && !target.username && !target.password
}

parser.renderer.rules.link_open = (tokens, index, options, _env, self) => {
    tokens[index].attrSet('target', '_blank')
    tokens[index].attrSet('rel', 'noopener noreferrer')
    return self.renderToken(tokens, index, options)
}
parser.renderer.rules.image = (tokens, index, _options, env) => {
    const description = tokens[index].content.trim()
    return escape(renderOptions(env)?.imageLabel?.(description) ?? description)
}

// Only decorate literal task prefixes in bullet items. Leave links, escapes and code alone.
parser.renderer.rules.paragraph_open = (tokens, index, options, env, self) => {
    const paragraph = self.renderToken(tokens, index, options)
    const labels = renderOptions(env)?.taskLabels
    const item = tokens[index - 1]
    if (!labels || item?.type !== 'list_item_open' || !/^[-+*]$/.test(item.markup)) return paragraph
    const inline = tokens[index + 1]
    const marker = /^\[([ xX])\][ \t]+/.exec(inline?.content ?? '')
    const first = inline?.children?.[0]
    if (!marker || first?.type !== 'text' || !first.content.startsWith(marker[0])) return paragraph
    first.content = first.content.slice(marker[0].length)
    const checked = marker[1] !== ' '
    const label = escape(checked ? labels.done : labels.open)
    return (
        paragraph +
        `<span class="md-task-marker${checked ? ' is-checked' : ''}" role="img" aria-label="${label}"></span> `
    )
}

parser.renderer.rules.table_open = (tokens, index, options, env, self) => {
    const table = self.renderToken(tokens, index, options)
    const label = renderOptions(env)?.tableLabel
    return label
        ? `<div class="md-table-scroll" role="region" aria-label="${escape(label)}" tabindex="0">${table}`
        : table
}
parser.renderer.rules.table_close = (tokens, index, options, env, self) =>
    self.renderToken(tokens, index, options) + (renderOptions(env)?.tableLabel ? '</div>\n' : '')

// Keep Markdown table alignment in the theme stylesheet and strip inline styles at the output boundary.
for (const rule of ['th_open', 'td_open']) {
    parser.renderer.rules[rule] = (tokens, index, options, _env, self) => {
        const token = tokens[index]
        const alignment = token.attrGet('style')
        if (alignment === 'text-align:center') token.attrSet('class', 'md-align-center')
        if (alignment === 'text-align:right') token.attrSet('class', 'md-align-right')
        return self.renderToken(tokens, index, options)
    }
}

function renderCode(source: string, info: string, { code }: RenderOptions = {}) {
    const text = escape(source)
    if (!code) return `<pre><code>${text}</code></pre>\n`

    const { name, language, plainText } = codeLanguage(info)
    const textClass = plainText ? ' class="md-plain-text"' : ''
    const label = escape(language?.name ?? (name || code.plainText))
    const languageAttribute = language ? ` data-markdown-language="${escape(language.name)}"` : ''
    return (
        `<div class="md-code-block"><div class="md-code-toolbar"><span class="md-code-language">${label}</span>` +
        `<button type="button" class="md-copy" data-markdown-copy aria-label="${escape(code.copy)}">` +
        `<span>${escape(code.copy)}</span><span>${escape(code.copied)}</span><span>${escape(code.copyFailed)}</span></button></div>` +
        `<pre${textClass} tabindex="0" role="region" aria-label="${label}"><code${languageAttribute}>${text}</code></pre></div>\n`
    )
}

parser.renderer.rules.fence = (tokens, index, _options, env) =>
    renderCode(tokens[index].content, tokens[index].info, renderOptions(env))
parser.renderer.rules.code_block = (tokens, index, _options, env) =>
    renderCode(tokens[index].content, '', renderOptions(env))

/** Use the reader's parser so fenced code, Setext headings and duplicate titles agree. */
export function markdownHeadings(source: string) {
    const tokens = parser.parse(source, {})
    return tokens.flatMap((token, index) => {
        if (token.type !== 'heading_open' || !token.map) return []
        const inline = tokens[index + 1]
        const label = inline.children
            ?.map((child) => (child.type === 'softbreak' ? ' ' : child.content))
            .join('')
            .trim()
        return [{ line: token.map[0] + 1, level: Number(token.tag.slice(1)), label: label || inline.content }]
    })
}

const policy = {
    ALLOWED_TAGS: [
        'div',
        'p',
        'br',
        'h1',
        'h2',
        'h3',
        'h4',
        'h5',
        'h6',
        'ul',
        'ol',
        'li',
        'hr',
        'blockquote',
        'em',
        'strong',
        'del',
        'a',
        'table',
        'thead',
        'tbody',
        'tr',
        'th',
        'td',
        'pre',
        'code',
        'span',
        'button',
    ],
    ALLOWED_ATTR: [
        'class',
        'href',
        'target',
        'rel',
        'start',
        'type',
        'role',
        'aria-label',
        'tabindex',
        'data-markdown-copy',
        'data-markdown-language',
    ],
    ALLOW_DATA_ATTR: false,
}

/** Render untrusted Markdown with HTTP(S) links and text placeholders for images. */
export function renderMarkdown(source: string, options: RenderOptions) {
    const env: RenderEnvironment = { markdownOptions: options }
    return DOMPurify.sanitize(parser.render(source, env), policy)
}

// Parse the entire reply: later reference definitions can change links in earlier paragraphs.
// Compare complete top-level blocks, never split HTML or Markdown on line breaks.
function renderBlocks(source: string, env: RenderEnvironment) {
    const tokens = parser.parse(source, env)
    const blocks: string[] = []
    let start = 0
    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i]
        if (token.level !== 0 || token.nesting === 1) continue
        const block = parser.renderer.render(tokens.slice(start, i + 1), parser.options, env)
        if (block) blocks.push(block)
        start = i + 1
    }
    return blocks
}

export function updateMarkdown(root: HTMLElement, source: string, options: RenderOptions, previous?: string[]) {
    const env: RenderEnvironment = { markdownOptions: options }
    const blocks = previous && renderBlocks(source, env)
    let keep = 0
    if (previous && blocks && root.childElementCount === previous.length) {
        while (keep < blocks.length && blocks[keep] === previous[keep]) keep++
        if (keep === blocks.length && keep === previous.length) return blocks
    }
    const html = blocks ? blocks.slice(keep).join('') : parser.render(source, env)
    const fragment = DOMPurify.sanitize(html, { ...policy, RETURN_DOM_FRAGMENT: true })
    if (!fragment) {
        root.replaceChildren()
        return
    }
    if (!keep) root.replaceChildren(fragment)
    else {
        // A block owns one element and its trailing whitespace. Leave the stable prefix in place.
        const first = root.children[keep]
        if (first) {
            const range = document.createRange()
            range.setStartBefore(first)
            range.setEnd(root, root.childNodes.length)
            range.deleteContents()
        }
        root.append(fragment)
    }
    return blocks
}
