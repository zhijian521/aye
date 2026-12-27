export interface Bookmark {
    id: string
    title: string
    url: string
    folderPath?: string[]
}

export type BookmarkChange =
    | { type: 'add'; bookmark: Bookmark }
    | { type: 'edit'; id: string; title: string; url: string }
    | { type: 'remove'; id: string }
    | { type: 'move'; id: string; beforeId: string | null }

export interface BookmarksApi {
    load(): Promise<Bookmark[]>
    save(changes: BookmarkChange[]): Promise<Bookmark[]>
}

export const bookmarkTitleLimit = 160
export const bookmarkUrlLimit = 2048
export const bookmarkLimit = 1000

export function bookmarkUrl(value: string) {
    if (value.length > bookmarkUrlLimit) return
    const url = URL.parse(value.trim())
    if (
        url &&
        ['http:', 'https:'].includes(url.protocol) &&
        !url.username &&
        !url.password &&
        url.href.length <= bookmarkUrlLimit
    )
        return url.href
}
