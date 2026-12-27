import { defineComponent, h } from 'vue'

const lineWidth = 1.8
const inkColor = 'var(--zj-icon-detail, currentColor)'
const shadeColor = 'var(--zj-icon-outline, var(--zj-icon-accent, color-mix(in srgb, currentColor 72%, transparent)))'

interface IconLayers {
    detail?: string
    shade?: string
    tint?: string | true
    solid?: string
    strokeWidth?: number
}

function layeredIcon(
    name: string,
    ink: string,
    { detail, shade, tint, solid, strokeWidth = lineWidth }: IconLayers = {},
) {
    const weight = `var(--zj-icon-stroke-width, ${strokeWidth})`
    const layers = [
        tint ? { d: tint === true ? ink : tint, fill: shadeColor, 'fill-opacity': 0.36 } : undefined,
        shade ? { d: shade, stroke: shadeColor, 'stroke-width': weight } : undefined,
        ink ? { d: detail ? `${ink} ${detail}` : ink, stroke: inkColor, 'stroke-width': weight } : undefined,
        solid ? { d: solid, fill: inkColor } : undefined,
    ].filter((layer) => layer !== undefined)

    return defineComponent({
        name,
        setup: () => () =>
            h(
                'svg',
                {
                    viewBox: '0 0 24 24',
                    width: '1em',
                    height: '1em',
                    fill: 'none',
                    'stroke-linecap': 'round',
                    'stroke-linejoin': 'round',
                    'aria-hidden': 'true',
                },
                layers.map((layer) => h('path', layer)),
            ),
    })
}

export const HomeIcon = layeredIcon(
    'HomeIcon',
    'M3.5 10 12 3l8.5 7v9a1 1 0 0 1-1 1h-4.75v-4.75a2.75 2.75 0 0 0-5.5 0V20H4.5a1 1 0 0 1-1-1Z',
    { tint: true },
)

export const BlocksIcon = layeredIcon('BlocksIcon', 'M4.5 4.5h5v5h-5Zm10 0h5v5h-5Zm0 10h5v5h-5Zm-10 0h5v5h-5Z', {
    tint: 'M14.5 4.5h5v5h-5Zm-10 10h5v5h-5Z',
})

export const AgentIcon = layeredIcon(
    'AgentIcon',
    'M6 8h12a3 3 0 0 1 3 3v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-6a3 3 0 0 1 3-3Z',
    { detail: 'M9 13v1.5m6-1.5v1.5', tint: true, shade: 'M12 8V4H9.75' },
)

export const SettingsIcon = layeredIcon(
    'SettingsIcon',
    `M9.3 5.4
    Q10.5 5.4 10.6 4.1 L10.7 2.9 Q12 1.1 13.3 2.9 L13.4 4.1
    Q13.5 5.4 14.7 5.4 Q15.6 6.2 16.6 5.4 L17.5 4.7
    Q19.7 4.3 19.3 6.5 L18.6 7.4 Q17.8 8.4 18.6 9.3
    Q18.6 10.5 19.9 10.6 L21.1 10.7 Q22.9 12 21.1 13.3 L19.9 13.4
    Q18.6 13.5 18.6 14.7 Q17.8 15.6 18.6 16.6 L19.3 17.5
    Q19.7 19.7 17.5 19.3 L16.6 18.6 Q15.6 17.8 14.7 18.6
    Q13.5 18.6 13.4 19.9 L13.3 21.1 Q12 22.9 10.7 21.1 L10.6 19.9
    Q10.5 18.6 9.3 18.6 Q8.4 17.8 7.4 18.6 L6.5 19.3
    Q4.3 19.7 4.7 17.5 L5.4 16.6 Q6.2 15.6 5.4 14.7
    Q5.4 13.5 4.1 13.4 L2.9 13.3 Q1.1 12 2.9 10.7 L4.1 10.6
    Q5.4 10.5 5.4 9.3 Q6.2 8.4 5.4 7.4 L4.7 6.5
    Q4.3 4.3 6.5 4.7 L7.4 5.4 Q8.4 6.2 9.3 5.4Z`,
    {
        detail: 'M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
        tint: 'M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
    },
)

const folderFrame =
    'M3.5 17.5V6a1.5 1.5 0 0 1 1.5-1.5h4.3L12 7h7a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5Z'

export const FolderIcon = layeredIcon('FolderIcon', `${folderFrame}M3.5 10H20.5`, {
    tint: 'M3.5 10H20.5v7.5A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5Z',
})

export const FolderPlusIcon = layeredIcon('FolderPlusIcon', folderFrame, { tint: true, detail: 'M9.5 13h5M12 10.5v5' })

const fileFrame =
    'M5.25 3.75H15l5.5 5.5v9.25a1.75 1.75 0 0 1-1.75 1.75H5.25a1.75 1.75 0 0 1-1.75-1.75v-13a1.75 1.75 0 0 1 1.75-1.75Z'
const fileFold = 'M15 3.75v4a1.5 1.5 0 0 0 1.5 1.5h4'

export const FilePlusIcon = layeredIcon('FilePlusIcon', fileFrame, {
    tint: true,
    shade: fileFold,
    detail: 'M8.25 13.75h6m-3-3v6',
})

export const CodeIcon = layeredIcon('CodeIcon', 'm7.5 7.5-4.5 4.5 4.5 4.5m9-9 4.5 4.5-4.5 4.5', {
    shade: 'm13.5 5.75-3 12.5',
})

export const PencilIcon = layeredIcon('PencilIcon', 'm4.5 15.5 11-11a2.83 2.83 0 0 1 4 4l-11 11-5 1Z', {
    tint: true,
    shade: 'm13.75 6.25 4 4',
})

export const MoreHorizontalIcon = layeredIcon('MoreHorizontalIcon', '', {
    shade: 'M5.5 4.75h13A2.75 2.75 0 0 1 21.25 7.5v9a2.75 2.75 0 0 1-2.75 2.75h-13a2.75 2.75 0 0 1-2.75-2.75v-9A2.75 2.75 0 0 1 5.5 4.75Z',
    strokeWidth: 2.2,
    solid: 'M8.75 12a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 1 1 2.5 0Zm4.5 0a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 1 1 2.5 0Zm4.5 0a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 1 1 2.5 0Z',
})

export const FolderOpenIcon = layeredIcon(
    'FolderOpenIcon',
    'm3.5 18.25 3-7a1.5 1.5 0 0 1 1.4-.95h12.5a1 1 0 0 1 .9 1.45l-2.8 5.75a2.5 2.5 0 0 1-2.25 1.4H4.2a.75.75 0 0 1-.7-.65Z',
    { shade: 'M3.5 18.25V6a1.5 1.5 0 0 1 1.5-1.5h4.3L12 7h5.5A1.5 1.5 0 0 1 19 8.5v1.8', tint: true },
)

export const ArchiveIcon = layeredIcon(
    'ArchiveIcon',
    'M6 8h12a3 3 0 0 1 3 3v5.75a2.25 2.25 0 0 1-2.25 2.25H5.25A2.25 2.25 0 0 1 3 16.75V11a3 3 0 0 1 3-3Z',
    {
        detail: 'M4.5 8 6 5.75A1.75 1.75 0 0 1 7.5 5h9a1.75 1.75 0 0 1 1.5.75L19.5 8m-10 4a1.5 1.5 0 0 0 1.5 1.5h2a1.5 1.5 0 0 0 1.5-1.5',
        tint: true,
        shade: 'M7.5 5V4a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v1',
    },
)

export const LibraryIcon = layeredIcon(
    'LibraryIcon',
    'M4.5 4h13.75A1.75 1.75 0 0 1 20 5.75v2A1.75 1.75 0 0 1 18.25 9.5H4.5A1.75 1.75 0 0 1 2.75 7.75v-2A1.75 1.75 0 0 1 4.5 4Z',
    {
        tint: true,
        shade: 'M10 12.75H6a2 2 0 0 0-2 2V18a2 2 0 0 0 2 2h13.25a2 2 0 0 0 2-2v-3.25a2 2 0 0 0-2-2h-4.5',
        detail: 'M10 9.5v7.25l2.375-1.6 2.375 1.6V9.5',
    },
)

export const BookOpenIcon = layeredIcon(
    'BookOpenIcon',
    'M12 6C9.5 4.4 6 4 3 4.5v13c3-.5 6.5 0 9 2 2.5-2 6-2.5 9-2v-13c-3-.5-6.5-.1-9 1.5Zm0 0v13.5m3.25-10h2.5',
    { tint: 'M12 6c2.5-1.6 6-2 9-1.5v13c-3-.5-6.5 0-9 2Z', shade: 'M6.25 9.5H8.75m-2.5 3.5H8.75' },
)

export const OverviewIcon = layeredIcon('OverviewIcon', 'M7.5 16v-4M12 16V9m4.5 7V5H20v11Z', {
    shade: 'M3 4v16h18',
    tint: 'M16.5 5H20v11h-3.5Z',
})

export const ChartLineIcon = layeredIcon('ChartLineIcon', 'm6.5 15 4.7-5 3 2.5L20.5 6m-4 0h4v4', {
    shade: 'M3 4v16h18',
})

export const WalletIcon = layeredIcon(
    'WalletIcon',
    'M19 8.5v-2A1.5 1.5 0 0 0 17.5 5H5a1.75 1.75 0 0 0 0 3.5h14.5A1.5 1.5 0 0 1 21 10v7.5A1.5 1.5 0 0 1 19.5 19H5A1.75 1.75 0 0 1 3.25 17.25V6.75M21 11.5h-4.5a2.25 2.25 0 0 0 0 4.5H21',
    { tint: 'M21 11.5h-4.5a2.25 2.25 0 0 0 0 4.5H21Z' },
)

export const CharactersIcon = layeredIcon(
    'CharactersIcon',
    'M13 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM3 19a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5',
    {
        shade: 'M16 4.25a3.25 3.25 0 0 1 0 6.5M17.25 14a4.75 4.75 0 0 1 4 4.75',
        tint: 'M3 19a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5Z',
    },
)

export const LockIcon = layeredIcon('LockIcon', 'M7 10V7a5 5 0 0 1 10 0v3m-5 5v2', {
    shade: 'M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z',
})
export const StarIcon = layeredIcon(
    'StarIcon',
    'm12 3 2.8 5.8 6.5.9-4.7 4.6 1.1 6.4-5.7-3-5.7 3 1.1-6.4-4.7-4.6 6.5-.9Z',
)
export const CollapseIcon = layeredIcon('CollapseIcon', 'm7 5 5 5 5-5m-10 14 5-5 5 5')
export const TargetIcon = layeredIcon('TargetIcon', 'M19 12a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z', {
    shade: 'M2.5 12h4m11 0h4m-9.5-9.5v4m0 11v4',
    solid: 'M14.3 12a2.3 2.3 0 1 1-4.6 0 2.3 2.3 0 0 1 4.6 0Z',
})

export const MapPinIcon = layeredIcon(
    'MapPinIcon',
    'M19 9.5C19 14 12 21 12 21S5 14 5 9.5a7 7 0 0 1 14 0Zm-4.75 0a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 0 1 4.5 0Z',
    { tint: 'M19 9.5C19 14 12 21 12 21V2.5a7 7 0 0 1 7 7Z' },
)

export const UpdatesIcon = layeredIcon(
    'UpdatesIcon',
    'M6 9a6 6 0 0 1 12 0c0 2.6 1 3.8 2.4 6a1 1 0 0 1-.6 1.6 26 26 0 0 1-15.6 0 1 1 0 0 1-.6-1.6C5 12.8 6 11.6 6 9Z',
    {
        detail: 'M14.25 9.5a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 0 1 4.5 0Z',
        tint: true,
        shade: 'M8.75 17.75a3.5 3.5 0 0 0 6.5 0',
    },
)

const clockInk = 'M12 3.25a8.75 8.75 0 0 1 0 17.5m0-13.5v5l3.25 2'
const clockLayers = { shade: 'm8.5 4.1-.4.2M5.4 6.2l-.3.4M3.6 9.75l-.1.45m0 3.6.1.45m1.5 3.15.3.4m2.7 1.9.4.2' }

export const AlarmClockIcon = layeredIcon(
    'AlarmClockIcon',
    'M19.5 12.75a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM12 8.5v4.5l2.75 1.5',
    { shade: 'm4 6 3-2.75m10 0L20 6M7.5 19l-1.25 2m10.25-2 1.25 2' },
)

export const ToolboxIcon = layeredIcon(
    'ToolboxIcon',
    'M4.5 8h15A1.5 1.5 0 0 1 21 9.5v9A1.5 1.5 0 0 1 19.5 20h-15A1.5 1.5 0 0 1 3 18.5v-9A1.5 1.5 0 0 1 4.5 8Zm3.5 0V5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v3',
    { shade: 'M3 12.75h18', solid: 'M9.5 11.25h5v3.75h-5Z' },
)

export const MegaphoneIcon = layeredIcon(
    'MegaphoneIcon',
    'M10 8.5 18 4v16l-8-4.5H5a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h5Zm0 0v7m-4 0 1 4h3l-1-4',
    { shade: 'M21 9l1.25-.75M21 15l1.25.75', tint: 'm10 8.5 8-4.5v16l-8-4.5Z' },
)

const calendarFrame = 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2.5-2.5V7m9-4.5V7M3 9h18'
const calendarHeader = 'M5 5h14a2 2 0 0 1 2 2v2H3V7a2 2 0 0 1 2-2Z'

export const CalendarIcon = layeredIcon('CalendarIcon', calendarFrame, {
    tint: calendarHeader,
    solid: 'M10 12.5h4v4h-4Z',
})

export const CalculatorIcon = layeredIcon(
    'CalculatorIcon',
    'M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM8 6.5h8v3H8Z',
    { tint: 'M8 6.5h8v3H8Z', solid: 'M8 12.5h2.5V15H8Zm5.5 0H16V15h-2.5ZM8 16.5h2.5V19H8Zm5.5 0H16V19h-2.5Z' },
)

const sidebarFrame =
    'M4.4 4.5h15.2A2.4 2.4 0 0 1 22 6.9v10.2a2.4 2.4 0 0 1-2.4 2.4H4.4A2.4 2.4 0 0 1 2 17.1V6.9a2.4 2.4 0 0 1 2.4-2.4Z'

export const SidebarToggleIcon = layeredIcon('SidebarToggleIcon', '', {
    shade: sidebarFrame,
    solid: 'M6.9 7.5h1.2a.9.9 0 0 1 .9.9v7.2a.9.9 0 0 1-.9.9H6.9a.9.9 0 0 1-.9-.9V8.4a.9.9 0 0 1 .9-.9Z',
})

export const DashboardIcon = layeredIcon(
    'DashboardIcon',
    'M9.5 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm0 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm0-10h11m-11 10h11',
    { tint: 'M9.5 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm0 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z' },
)

export const StatusIcon = layeredIcon(
    'StatusIcon',
    'M13.5 3.5a8.65 8.65 0 0 1 0 17m1.75-8.5a3.25 3.25 0 1 1-6.5 0 3.25 3.25 0 0 1 6.5 0Z',
    { shade: 'M10.5 3.5a8.65 8.65 0 0 0 0 17' },
)

export const ActivityIcon = layeredIcon('ActivityIcon', 'M6.5 12 9 6l4 12 2.5-6h2.75', {
    shade: 'M2.5 12h4',
    solid: 'M22 12a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0Z',
})

export const WorkspaceIcon = layeredIcon(
    'WorkspaceIcon',
    'm12 2.5 8.5 5v9l-8.5 5-8.5-5v-9Zm-8.5 5 8.5 5 8.5-5M12 12.5v9m4-11.35L7.5 5.15',
    { tint: 'm12 12.5 8.5-5v9l-8.5 5Z' },
)

export const SharedProjectsIcon = layeredIcon(
    'SharedProjectsIcon',
    'M10 4.5h8.5a1 1 0 0 1 1 1V14m-5.5 5.5H5.5a1 1 0 0 1-1-1V10m3 6.5 8.5-8.5m-4.25.75 4.25-.75-.75 4.25',
    { shade: 'M10 4.5v2m9.5 7.5h-2M14 19.5v-2M4.5 10h2' },
)

export const ExploreIcon = layeredIcon(
    'ExploreIcon',
    'M14.75 20.5A9 9 0 1 1 21 11.75m-8.5 0 3 7.75 1.4-3.5 3.6-1.5-8-2.75Z',
    { shade: 'M4 8.5h5l1.25-2.75V3.5m-5 13 3.5-2.25v-2.5h2', tint: 'm12.5 11.75 3 7.75 1.4-3.5 3.6-1.5Z' },
)

export const ReviewIcon = layeredIcon(
    'ReviewIcon',
    'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3v-3a1 1 0 0 1-1-1V6a2 2 0 0 1 2-2Z',
    { detail: 'M8.5 11.5l2.35 2.35L15.5 9', tint: true },
)

export const RailShareIcon = layeredIcon(
    'RailShareIcon',
    'M8.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm12-6.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm0 13a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
    { shade: 'm8.1 10.7 7.8-3.9m-7.8 6.5 7.8 3.9' },
)

export const ServersIcon = layeredIcon(
    'ServersIcon',
    'M5 4h14a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm0 10h14a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2ZM6.5 7H8m-1.5 10H8',
    { tint: 'M5 14h14a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2Z' },
)

export const RecentIcon = layeredIcon('RecentIcon', clockInk, clockLayers)

// Small, high-frequency actions use a single contour at the same 24-unit scale.
const crossMark = 'm6 6 12 12m0-12L6 18'
const checkMark = 'm5.5 12.25 4.25 4.25 8.75-9'
const plusMark = 'M5 12h14M12 5v14'
export const CheckIcon = layeredIcon('CheckIcon', checkMark)
export const CloseIcon = layeredIcon('CloseIcon', crossMark)
export const PlusIcon = layeredIcon('PlusIcon', plusMark)
export const MinusIcon = layeredIcon('MinusIcon', 'M5.25 12h13.5')
export const SquareIcon = layeredIcon(
    'SquareIcon',
    'M6.75 5.25h10.5a1.5 1.5 0 0 1 1.5 1.5v10.5a1.5 1.5 0 0 1-1.5 1.5H6.75a1.5 1.5 0 0 1-1.5-1.5V6.75a1.5 1.5 0 0 1 1.5-1.5Z',
)
export const RestoreWindowIcon = layeredIcon(
    'RestoreWindowIcon',
    'M5.6 9.15h7.9a1.35 1.35 0 0 1 1.35 1.35v7.9a1.35 1.35 0 0 1-1.35 1.35H5.6a1.35 1.35 0 0 1-1.35-1.35v-7.9A1.35 1.35 0 0 1 5.6 9.15ZM9.4 6.9V5.6a1.35 1.35 0 0 1 1.35-1.35h7.65a1.35 1.35 0 0 1 1.35 1.35v7.65a1.35 1.35 0 0 1-1.35 1.35h-1.3',
)
export const ChevronLeftIcon = layeredIcon('ChevronLeftIcon', 'm14.5 6-6 6 6 6')
export const ChevronRightIcon = layeredIcon('ChevronRightIcon', 'm9.5 6 6 6-6 6')
export const ChevronDownIcon = layeredIcon('ChevronDownIcon', 'm6 9.5 6 6 6-6')
export const ArrowRightIcon = layeredIcon('ArrowRightIcon', 'M4 12h15m-6-6 6 6-6 6')
export const ArrowUpIcon = layeredIcon('ArrowUpIcon', 'M12 20V5m-6 6 6-6 6 6')
export const ArrowDownIcon = layeredIcon('ArrowDownIcon', 'M12 4v15m-6-6 6 6 6-6')
export const ArrowUpRightIcon = layeredIcon('ArrowUpRightIcon', 'm6 18 12-12M9.5 6H18v8.5')
export const ArrowDownLeftIcon = layeredIcon('ArrowDownLeftIcon', 'M18 6 6 18m8.5 0H6V9.5')
export const MoveHorizontalIcon = layeredIcon('MoveHorizontalIcon', 'M4 12h16m-12-4-4 4 4 4m8-8 4 4-4 4')
export const SearchIcon = layeredIcon(
    'SearchIcon',
    'M16.5 10.25a6.25 6.25 0 1 1-12.5 0 6.25 6.25 0 0 1 12.5 0ZM15 15l4.75 4.75',
)
export const PlayIcon = layeredIcon('PlayIcon', 'M7.75 4.75 20 12 7.75 19.25Z', { tint: true })
export const GripIcon = layeredIcon('GripIcon', '', {
    solid: 'M8 5h2v2H8Zm6 0h2v2h-2ZM8 11h2v2H8Zm6 0h2v2h-2ZM8 17h2v2H8Zm6 0h2v2h-2Z',
})

const statusRing = 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z'
export const CircleCheckIcon = layeredIcon('CircleCheckIcon', 'm7.5 12.25 3 3 6-6.25', { shade: statusRing })
export const CircleCloseIcon = layeredIcon('CircleCloseIcon', 'm9 9 6 6m0-6-6 6', { shade: statusRing })
export const InfoIcon = layeredIcon('InfoIcon', 'M12 11.5v4.75', {
    shade: statusRing,
    solid: 'M13.1 8a1.1 1.1 0 1 1-2.2 0 1.1 1.1 0 0 1 2.2 0Z',
})
export const WarningIcon = layeredIcon('WarningIcon', 'M12 9v4.5', {
    shade: 'm10.7 4.2-7.6 13a1.5 1.5 0 0 0 1.3 2.3h15.2a1.5 1.5 0 0 0 1.3-2.3l-7.6-13a1.5 1.5 0 0 0-2.6 0Z',
    solid: 'M13.1 16.5a1.1 1.1 0 1 1-2.2 0 1.1 1.1 0 0 1 2.2 0Z',
})

const cloudFrame = 'M7.25 19a4.75 4.75 0 0 1-.8-9.43 6 6 0 0 1 11.5-1.24A5.4 5.4 0 0 1 17 19Z'
export const CloudIcon = layeredIcon('CloudIcon', cloudFrame, { tint: true })
export const CloudCheckIcon = layeredIcon('CloudCheckIcon', 'm8.5 13.3 2.2 2.2 4.6-4.75', { shade: cloudFrame })
export const CloudAlertIcon = layeredIcon('CloudAlertIcon', 'M12 9v4', {
    shade: cloudFrame,
    solid: 'M13 16a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z',
})
export const RefreshIcon = layeredIcon('RefreshIcon', 'M20 4v5h-5M4 20v-5h5', {
    shade: 'M4.25 9a8.25 8.25 0 0 1 13.6-3L20 9m-.25 6a8.25 8.25 0 0 1-13.6 3L4 15',
})
export const ResetIcon = layeredIcon('ResetIcon', 'M4 4.5v5h5', {
    shade: 'm4 9.5 2.4-3A8.25 8.25 0 1 1 4.3 15',
})
export const HistoryIcon = layeredIcon('HistoryIcon', 'M4 4.5v5h5M12 8.25v4.25l3.25 1.75', {
    shade: 'm4 9.5 2.4-3A8.25 8.25 0 1 1 4.3 15',
})

export const CalendarScheduleIcon = layeredIcon('CalendarScheduleIcon', 'M12 11.75v5.75m-2.75-2.75L12 17.5l2.75-2.75', {
    shade: calendarFrame,
    tint: calendarHeader,
})
export const CalendarPlusIcon = layeredIcon('CalendarPlusIcon', 'M8.75 14.75h6.5M12 11.5V18', {
    shade: calendarFrame,
    tint: calendarHeader,
})
export const CalendarCheckIcon = layeredIcon('CalendarCheckIcon', 'm8.25 14.5 2.5 2.5 5-5', {
    shade: calendarFrame,
    tint: calendarHeader,
})
export const FileTextIcon = layeredIcon('FileTextIcon', 'M7.5 12h8m-8 4h6', { shade: `${fileFrame}${fileFold}` })
export const NotebookIcon = layeredIcon(
    'NotebookIcon',
    'M7 4h11a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm2 4h6m-6 4h4',
    { shade: 'M3 8h4m-4 4h4m-4 4h4', tint: 'M7 4h2v16H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z' },
)
export const ListIcon = layeredIcon('ListIcon', 'M9 6h11M9 12h11M9 18h11', {
    solid: 'M4 5h2v2H4Zm0 6h2v2H4Zm0 6h2v2H4Z',
})
export const ChecklistIcon = layeredIcon('ChecklistIcon', 'm3 6 1.75 1.75L8 4.5M3.5 11h4v4h-4Zm0 7h4v4h-4Z', {
    shade: 'M11.5 6h8.5m-8.5 7H20m-8.5 7H20',
})
export const ChartColumnIcon = layeredIcon('ChartColumnIcon', 'M4 18v-5h3.5v5Zm6-10h3.5v10H10Zm6-4h3.5v14H16Z', {
    shade: 'M3 21h18',
    tint: 'M10 8h3.5v10H10Z',
})

const transferTray = 'M4 16v2.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V16'
export const DownloadIcon = layeredIcon('DownloadIcon', 'M12 4v11m-4-4 4 4 4-4', { shade: transferTray })
export const UploadIcon = layeredIcon('UploadIcon', 'M12 15V4m-4 4 4-4 4 4', { shade: transferTray })
export const ExternalLinkIcon = layeredIcon('ExternalLinkIcon', 'm10.5 13.5 9-9m-5.5 0h5.5V10', {
    shade: 'M10.5 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4.5',
})
export const GlobeIcon = layeredIcon('GlobeIcon', 'M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0Z', {
    shade: 'M3.5 12h17M12 3.5c2.2 0 4 3.8 4 8.5s-1.8 8.5-4 8.5-4-3.8-4-8.5 1.8-8.5 4-8.5Z',
    strokeWidth: 1.65,
})
export const LinkIcon = layeredIcon('LinkIcon', 'm9.25 14.75 5.5-5.5', {
    shade: 'm8 10-3 3a4.25 4.25 0 0 0 6 6l3-3M10 8l3-3a4.25 4.25 0 0 1 6 6l-3 3',
})
export const EyeIcon = layeredIcon('EyeIcon', 'M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z', {
    shade: 'M2.75 12c2.5-4.25 5.75-6.25 9.25-6.25s6.75 2 9.25 6.25c-2.5 4.25-5.75 6.25-9.25 6.25s-6.75-2-9.25-6.25Z',
})
export const UserIcon = layeredIcon(
    'UserIcon',
    'M16 7.75a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm-11 12.5v-.5a5.25 5.25 0 0 1 5.25-5.25h3.5A5.25 5.25 0 0 1 19 19.75v.5',
    {
        tint: 'M5 20.25v-.5a5.25 5.25 0 0 1 5.25-5.25h3.5A5.25 5.25 0 0 1 19 19.75v.5Z',
    },
)
export const TrashIcon = layeredIcon('TrashIcon', 'M4 6.75h16M9 6.75V4h6v2.75m-5 3.75v6m4-6v6', {
    shade: 'm6 6.75.9 12A1.5 1.5 0 0 0 8.4 20h7.2a1.5 1.5 0 0 0 1.5-1.25l.9-12',
})
export const ShieldCheckIcon = layeredIcon('ShieldCheckIcon', 'm8.4 11.9 2.5 2.5 4.8-4.8', {
    shade: 'M12 3.5 4.7 6.4v5.2c0 4 2.4 6.7 7.3 9.1 4.9-2.4 7.3-5.1 7.3-9.1V6.4Z',
    tint: 'M12 3.5 4.7 6.4v5.2c0 4 2.4 6.7 7.3 9.1Z',
})

const packageFrame = 'm12 3.25 8.25 4.5v8.5L12 20.75l-8.25-4.5v-8.5ZM3.75 7.75 12 12l8.25-4.25M12 12v8.75'
export const PackageIcon = layeredIcon('PackageIcon', packageFrame, {
    tint: 'M12 12l8.25-4.25v8.5L12 20.75Z',
    shade: 'm8 5.5 8.25 4.3v3.5',
})
export const PackagePlusIcon = layeredIcon('PackagePlusIcon', 'M17.5 14v7m-3.5-3.5h7', {
    shade: 'M20.25 11V7.75L12 3.25l-8.25 4.5v8.5L12 20.75m0-7.75v-1L3.75 7.75M12 12l8.25-4.25m-12.25-2.25 8.25 4.3',
})
export const CoinsIcon = layeredIcon(
    'CoinsIcon',
    'M16 7.25c0 1.8-2.8 3.25-6.25 3.25S3.5 9.05 3.5 7.25 6.3 4 9.75 4 16 5.45 16 7.25ZM3.5 7.25v7.5C3.5 16.55 6.3 18 9.75 18M3.5 11c0 1.8 2.8 3.25 6.25 3.25',
    {
        shade: 'M20.5 14c0 1.55-2.15 2.8-4.8 2.8s-4.8-1.25-4.8-2.8 2.15-2.8 4.8-2.8 4.8 1.25 4.8 2.8Zm-9.6 0v3.5c0 1.55 2.15 2.8 4.8 2.8s4.8-1.25 4.8-2.8V14',
    },
)
