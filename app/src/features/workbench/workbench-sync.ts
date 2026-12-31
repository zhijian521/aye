import { computed, shallowRef, watch, type Ref } from 'vue'
import type { BookmarksApi } from '../../contracts/bookmarks'
import type { HomeShortcutsApi } from '../../contracts/home-shortcuts'
import { t } from '../../localization'
import { moduleSession, type Workspace } from '../../shared/workspace'
import { createBookmarkIconLoader } from './bookmark-icons'
import { useHomeShortcuts } from './home-shortcuts'
import { useBookmarks } from './use-bookmarks'

export interface WorkbenchSession {
    owner: string
    session: number
}

interface WorkbenchAccount {
    workspaceOwner: Readonly<Ref<string | undefined>>
    serviceOrigin: Readonly<Ref<string>>
    bookmarks(session: number): BookmarksApi
    homeShortcuts(session: number): HomeShortcutsApi
    bookmarkIcon(host: string, origin: string): Promise<string | undefined>
}

export function useWorkbenchSync(
    workspace: Workspace | undefined,
    connection: Readonly<Ref<WorkbenchSession | undefined>>,
    account: WorkbenchAccount,
    review: () => void,
) {
    const owner = computed(() =>
        workspace ? (workspace.current.value?.owner ?? undefined) : account.workspaceOwner.value,
    )
    const session = computed(() => {
        const auth = moduleSession(workspace, connection.value, 'bookmarks')
        // 暂停和恢复不改变登录会话。每次重新授权都要隔离此前的下载、上传回执与图标请求。
        if (auth && auth.owner === owner.value) return { owner: auth.owner, session: auth.session }
    })
    const bookmarks = useBookmarks(session, owner, account.bookmarks, workspace)
    const shortcutSettings = useHomeShortcuts(workspace, owner, session, account.homeShortcuts)
    const bookmarkIcons = shallowRef<(host: string) => Promise<string | undefined>>(async () => undefined)
    watch(
        [session, account.serviceOrigin],
        ([auth, origin], _, cleanup) => {
            const icons = createBookmarkIconLoader(
                workspace && !auth ? undefined : (host) => account.bookmarkIcon(host, origin),
            )
            bookmarkIcons.value = icons.get
            cleanup(icons.dispose)
        },
        { immediate: true, flush: 'sync' },
    )
    const workbenchSync = computed(() => ({
        review,
        session: session.value?.session,
        syncing: bookmarks.syncing.value || shortcutSettings.syncing.value,
        error: bookmarks.error.value || shortcutSettings.syncError.value,
        conflict: shortcutSettings.conflict.value
            ? t('home.shortcutConflict')
            : bookmarks.conflicts.value
              ? t('syncSettings.bookmarkConflict')
              : '',
        lastSynced:
            bookmarks.lastSynced.value && shortcutSettings.lastSynced.value
                ? Math.max(bookmarks.lastSynced.value, shortcutSettings.lastSynced.value)
                : 0,
        async retry() {
            await Promise.all([bookmarks.refresh(), shortcutSettings.sync()])
        },
    }))
    return { bookmarks, shortcutSettings, bookmarkIcons, workbenchSync }
}
