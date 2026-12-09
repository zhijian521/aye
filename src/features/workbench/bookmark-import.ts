import { bookmarkTitleLimit, bookmarkUrl } from '../../contracts/bookmarks'
import type { Bookmark } from '../../contracts/bookmarks'

const importFileLimit = 16 * 1024 * 1024

export async function readBookmarkExport(file: File) {
  if (file.size > importFileLimit) throw new Error('书签文件不能超过 16 MiB。')
  // A detached template keeps scripts, frames and image resources inactive.
  const html = await file.text()
  if (!/^\s*<!doctype\s+netscape-bookmark-file-1\s*>/i.test(html)) {
    throw new Error('请选择浏览器导出的 HTML 书签文件。')
  }
  const template = document.createElement('template')
  template.innerHTML = html
  const root = template.content.querySelector('dl')
  if (!root) throw new Error('书签文件缺少目录。')
  const bookmarks: Bookmark[] = []
  let skipped = 0
  for (const link of root.querySelectorAll('a[href]')) {
    const url = bookmarkUrl(link.getAttribute('href') ?? '')
    if (!url) {
      skipped++
      continue
    }
    const title = (link.textContent?.trim() || new URL(url).hostname).slice(0, bookmarkTitleLimit)
    bookmarks.push({ id: crypto.randomUUID(), title, url })
  }
  return { bookmarks, skipped }
}
