import { computed, nextTick, reactive, ref, toRefs, useTemplateRef, watch } from 'vue'
import { bookmarkUrl, type Bookmark } from '../../contracts/bookmarks'
import type { NotesEntry } from '../../contracts/notes'
import { t } from '../../localization'
import { ZhijianIcons } from '../../ui'
import type { Engine, HomeLauncher } from './home'
import bingIcon from './engines/bing.svg'
import duckDuckGoIcon from './engines/duckduckgo.svg'
import googleIcon from './engines/google.svg'

export type QuickSource = {
    launcher: HomeLauncher
    searchEngine: Engine
    notes: readonly NotesEntry[]
    bookmarks: readonly Bookmark[]
    openExternal?: (url: string) => Promise<void>
}
const workbench = 'workbench'
type Mode = 'search' | 'chat' | 'agent'
export function createQuickDraft() {
    return reactive({ mode: 'search' as Mode, query: '', local: false, resume: false, projectId: workbench })
}
export type QuickDraft = ReturnType<typeof createQuickDraft>
export type ComposerProps = QuickSource & { draft?: QuickDraft; floating?: boolean }

export async function openWebLink(value: string, openExternal?: QuickSource['openExternal']) {
    const url = bookmarkUrl(value)
    if (!url) throw new Error(t('home.invalidUrl'))
    if (openExternal) await openExternal(url)
    else window.open(url, '_blank', 'noopener,noreferrer')
}

export function useQuickComposer(props: ComposerProps, done: () => void) {
    const draft = props.draft ?? createQuickDraft()
    const { mode, query, local, resume, projectId } = toRefs(draft)
    const value = computed(() => query.value.trim())
    const input = useTemplateRef<HTMLTextAreaElement>('input')
    const root = useTemplateRef<HTMLElement>('root')
    const showing = ref(false)
    const highlighted = ref<string>()
    const error = ref('')
    const engines = [
        { value: 'google', label: 'Google', url: 'https://www.google.com/search?q=', icon: googleIcon },
        { value: 'bing', label: 'Bing', url: 'https://www.bing.com/search?q=', icon: bingIcon },
        { value: 'duckduckgo', label: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=', icon: duckDuckGoIcon },
    ] as const
    const engine = computed(() => engines.find((item) => item.value === props.searchEngine) ?? engines[0])
    const sources = computed(() => [...engines, { value: 'local', label: t('home.local') }])
    const development = computed(() => props.launcher.development)
    const missingProject = computed(
        () =>
            projectId.value !== workbench && !development.value?.options.some((item) => item.value === projectId.value),
    )
    const projectOptions = computed(() => [
        ...(missingProject.value
            ? [{ value: projectId.value, label: t('home.reselectWorkspace'), disabled: true }]
            : []),
        { value: workbench, label: t('agent.nav.assistant') },
        ...(development.value?.options ?? []),
        ...(development.value
            ? [{ value: 'choose', label: t('agent.projects.choose'), disabled: development.value.busy }]
            : []),
    ])
    const unavailable = computed(
        () => (mode.value === 'chat' && !props.launcher.chat) || (mode.value === 'agent' && !props.launcher.workbench),
    )
    const busy = computed(
        () =>
            mode.value === 'agent' &&
            projectId.value !== workbench &&
            (missingProject.value || !!development.value?.busy),
    )
    const placeholder = computed(() => {
        if (mode.value === 'agent') return t('home.agentHint')
        if (mode.value === 'chat') return t('home.chatHint')
        return t(local.value ? 'home.localHint' : 'home.searchPlaceholder')
    })
    const action = computed(() => {
        if (mode.value === 'chat') return t('home.openChat')
        if (mode.value === 'agent') return t('home.openProject')
        return t(local.value ? 'home.local' : 'home.openBrowser')
    })

    function changeMode(next: Mode) {
        showing.value = false
        error.value = ''
        mode.value = next
        if (next === 'agent') development.value?.load()
        if (next === 'search') suggest()
        void nextTick(() => input.value?.focus())
    }

    function changeEngine(id: string) {
        local.value = id === 'local'
        const next = engines.find((item) => item.value === id)
        if (next) props.launcher.setEngine(next.value)
        input.value?.focus()
        suggest()
    }

    function focus() {
        input.value?.focus()
        if (mode.value === 'search') suggest()
    }
    function focusLocal() {
        local.value = true
        changeMode('search')
        input.value?.select()
    }

    async function selectProject(id: string) {
        error.value = ''
        if (id !== 'choose') projectId.value = id
        else {
            const chosen = await development.value?.choose()
            if (chosen && input.value) projectId.value = chosen.id
        }
        input.value?.focus()
    }
    const visiting = ref(false)
    async function visit(url: string) {
        if (visiting.value) return
        error.value = ''
        visiting.value = true
        const original = query.value
        try {
            await openWebLink(url, props.openExternal)
            if (input.value && query.value === original && mode.value === 'search') done()
        } catch (cause) {
            error.value = cause instanceof Error ? cause.message : t('home.browserError')
        } finally {
            visiting.value = false
        }
    }

    function enter(target: 'chat' | 'agent') {
        showing.value = false
        if (mode.value !== target) changeMode(target)
        if (unavailable.value || busy.value || visiting.value) return
        if (target === 'chat') {
            if (props.launcher.chat?.open(value.value, resume.value && !!props.launcher.chat.current)) done()
            else error.value = t('home.draftBusy')
            return
        }
        if (projectId.value === workbench) {
            if (props.launcher.workbench?.open(value.value)) done()
            else error.value = t('home.draftBusy')
            return
        }
        if (value.value.length > 2000) {
            error.value = t('home.objectiveLimit')
            return
        }
        const directory = development.value
        if (directory?.open(value.value, projectId.value)) done()
        else error.value = t('home.projectDraftBusy')
    }

    type Suggestion = {
        id: string
        label: string
        kind: string
        icon: typeof ZhijianIcons.SearchIcon
        image?: string
        run: () => void
    }
    const results = computed(() => {
        const rows: Suggestion[] = []
        if (!showing.value || !value.value || mode.value !== 'search') return rows
        const term = value.value.toLowerCase()
        const matches = (text: string) => text.toLowerCase().includes(term)
        if (!local.value) {
            const direct = /^https?:\/\//i.test(value.value) || /^[\w-]+(?:\.[\w-]+)+(?:[/:?#].*)?$/i.test(value.value)
            const url = direct
                ? /^https?:\/\//i.test(value.value)
                    ? value.value
                    : 'https://' + value.value
                : engine.value.url + encodeURIComponent(value.value)
            rows.push({
                id: 'web',
                label: value.value,
                kind: direct ? t('home.openBrowser') : engine.value.label,
                icon: ZhijianIcons.GlobeIcon,
                image: direct ? undefined : engine.value.icon,
                run: () => visit(url),
            })
        }
        const groups: Suggestion[][] = [[], [], []]
        const [tasks, notes, links] = groups
        for (const project of props.launcher.projects) {
            if (tasks.length >= 3) break
            if (project.archived) continue
            for (const task of project.tasks) {
                if (!matches(task.title)) continue
                tasks.push({
                    id: `task:${project.id}:${task.id}`,
                    label: task.title,
                    kind: t('nav.tasks'),
                    icon: ZhijianIcons.ChecklistIcon,
                    run: () => {
                        props.launcher.openTask({ projectId: project.id, taskId: task.id })
                        done()
                    },
                })
                if (tasks.length >= 3) break
            }
        }
        for (const note of props.notes) {
            if (matches(note.title))
                notes.push({
                    id: `note:${note.id}`,
                    label: note.title,
                    kind: t('nav.notes'),
                    icon: ZhijianIcons.NotebookIcon,
                    run: () => {
                        props.launcher.openNote(note.id)
                        done()
                    },
                })
            if (notes.length >= 3) break
        }
        for (const link of props.bookmarks) {
            if (matches(link.title) || matches(link.url))
                links.push({
                    id: `bookmark:${link.id}`,
                    label: link.title,
                    kind: t('home.bookmarks'),
                    icon: ZhijianIcons.LibraryIcon,
                    run: () => visit(link.url),
                })
            if (links.length >= 3) break
        }
        for (let i = 0; i < 3; ++i) {
            for (const group of groups) if (group[i] && rows.length < (local.value ? 5 : 4)) rows.push(group[i])
        }
        if (!local.value && props.launcher.chat)
            rows.push({
                id: 'chat',
                label: t('home.openChat'),
                kind: '',
                icon: ZhijianIcons.RecentIcon,
                run: () => enter('chat'),
            })
        if (!local.value && props.launcher.workbench)
            rows.push({
                id: 'agent',
                label: t('home.openProject'),
                kind: '',
                icon: ZhijianIcons.AgentIcon,
                run: () => changeMode('agent'),
            })
        return rows
    })

    // 笔记和书签后台刷新时，键盘选择跟随条目，不跟随它在列表里的位置。
    const cursor = computed(() =>
        highlighted.value ? results.value.findIndex((row) => row.id === highlighted.value) : 0,
    )

    function suggest() {
        highlighted.value = undefined
        showing.value = !!value.value && mode.value === 'search'
    }
    watch(
        query,
        () => {
            error.value = ''
            suggest()
        },
        { flush: 'sync' },
    )

    function onFocusOut(event: FocusEvent) {
        if (document.hasFocus() && !root.value?.contains(event.relatedTarget as Node | null)) showing.value = false
    }

    function submit() {
        if (mode.value !== 'search') return enter(mode.value)
        if (!showing.value) suggest()
        const item = results.value[cursor.value]
        if (!item) return input.value?.focus()
        showing.value = false
        item.run()
    }

    function keydown(event: KeyboardEvent) {
        if (event.isComposing || event.keyCode === 229) return
        if (event.key === 'Escape' && showing.value && !props.floating) {
            event.stopPropagation()
            showing.value = false
        }
        if (event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
            event.preventDefault()
            if (!event.repeat) submit()
        }
        if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && results.value.length) {
            event.preventDefault()
            const count = results.value.length
            const start = cursor.value < 0 && event.key === 'ArrowUp' ? 0 : cursor.value
            highlighted.value = results.value[(start + (event.key === 'ArrowDown' ? 1 : -1) + count) % count].id
            void nextTick(() => root.value?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }))
        }
    }

    function clearQuery() {
        query.value = ''
        input.value?.focus()
    }

    function runRow(row: (typeof results.value)[number]) {
        showing.value = false
        row.run()
    }

    if (mode.value === 'agent') development.value?.load()
    return {
        query,
        mode,
        local,
        resume,
        showing,
        results,
        cursor,
        engine,
        sources,
        development,
        projectOptions,
        selected: projectId,
        busy,
        unavailable,
        action,
        placeholder,
        error,
        changeMode,
        changeEngine,
        selectProject,
        submit,
        keydown,
        onFocusOut,
        suggest,
        clearQuery,
        runRow,
        focus,
        focusLocal,
    }
}
