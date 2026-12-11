import { t } from '../../localization'
import MarkdownIt from 'markdown-it'

const parser = new MarkdownIt({ html: false, linkify: false, breaks: false })
const defaultLinkOpen = parser.renderer.rules.link_open
parser.validateLink = url => {
  if (!/^https?:\/\//i.test(url)) return false
  try {
    const target = new URL(url)
    return !!target.hostname && !target.username && !target.password
  } catch { return false }
}
parser.renderer.rules.link_open = (tokens, index, options, env, self) => {
  tokens[index].attrSet('target', '_blank')
  tokens[index].attrSet('rel', 'noopener noreferrer')
  return defaultLinkOpen?.(tokens, index, options, env, self) ?? self.renderToken(tokens, index, options)
}
parser.renderer.rules.image = (tokens, index) => {
  const description = tokens[index].content.trim()
  return parser.utils.escapeHtml(description ? t('notes.imageDescription', { description }) : t('notes.imagePlaceholder'))
}

// 渲染器禁用原始 HTML 和图片，所有可点击链接限于 HTTP(S)。
export const renderMarkdown = (source: string) => parser.render(source)
