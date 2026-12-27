import { bookmarkTitleLimit, bookmarkUrl } from '../../contracts/bookmarks'
import type { WorkItem } from '../../contracts/workbench-tools'
import type { useBookmarks } from './use-bookmarks'

type Bookmarks = ReturnType<typeof useBookmarks>

export function bookmarkCatalog(bookmarks: Bookmarks, query: unknown) {
    if (bookmarks.loading.value || (query !== null && typeof query !== 'string')) throw new Error()
    const term = query?.trim().toLowerCase()
    return bookmarks.items.value.flatMap(({ title, url, folderPath }) => {
        const site = URL.parse(url)?.hostname
        const folders = folderPath ?? []
        if (!site || (term && ![title, site, ...folders].some((text) => text.toLowerCase().includes(term)))) return []
        return [{ title, site, folders }]
    })
}

export function prepareBookmark(bookmarks: Bookmarks, args: Record<string, unknown>, valid: () => boolean) {
    const url = typeof args.url === 'string' && bookmarkUrl(args.url)
    if (
        !url ||
        bookmarks.loading.value ||
        typeof args.title !== 'string' ||
        !args.title.trim() ||
        args.title.length > bookmarkTitleLimit
    )
        throw new Error()
    const bookmark = { id: crypto.randomUUID(), title: args.title.trim(), url }
    const item: WorkItem = {
        kind: 'bookmark',
        id: bookmark.id,
        operation: bookmark.id,
        title: bookmark.title,
        detail: url,
        date: '',
        projectId: '',
        included: true,
        status: 'preview',
    }
    return {
        items: [item],
        projects: [],
        async save(row: WorkItem) {
            const count = await bookmarks.importList([bookmark], valid)
            row.status = count ? 'saved' : 'exists'
        },
    }
}
