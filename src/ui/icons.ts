import { defineComponent, h } from 'vue'

const lineWidth = 1.8
const inkColor = 'var(--zj-icon-detail, currentColor)'
const shadeColor = 'var(--zj-icon-outline, color-mix(in srgb, currentColor 72%, transparent))'

interface IconLayers {
  detail?: string
  shade?: string
  tint?: string | true
  solid?: string
  strokeWidth?: number
}

function layeredIcon(name: string, ink: string, { detail, shade, tint, solid, strokeWidth = lineWidth }: IconLayers = {}) {
  const layers = [
    tint ? { d: tint === true ? ink : tint, fill: shadeColor, 'fill-opacity': .36 } : undefined,
    shade ? { d: shade, stroke: shadeColor, 'stroke-width': strokeWidth } : undefined,
    ink ? { d: detail ? `${ink} ${detail}` : ink, stroke: inkColor, 'stroke-width': strokeWidth } : undefined,
    solid ? { d: solid, fill: inkColor } : undefined,
  ].filter((layer) => layer !== undefined)

  return defineComponent({
    name,
    setup: () => () => h('svg', {
      viewBox: '0 0 24 24',
      fill: 'none',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    }, layers.map((layer) => h('path', layer))),
  })
}

export const HomeIcon = layeredIcon('HomeIcon',
  'M3.5 10 12 3l8.5 7v9a1 1 0 0 1-1 1h-4.75v-4.75a2.75 2.75 0 0 0-5.5 0V20H4.5a1 1 0 0 1-1-1Z',
  { tint: true },
)

export const BlocksIcon = layeredIcon('BlocksIcon',
  'M4.5 4.5h5v5h-5Zm10 0h5v5h-5Zm0 10h5v5h-5Zm-10 0h5v5h-5Z',
  { tint: 'M14.5 4.5h5v5h-5Zm-10 10h5v5h-5Z' },
)

export const AgentIcon = layeredIcon('AgentIcon',
  'M6 8h12a3 3 0 0 1 3 3v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-6a3 3 0 0 1 3-3Z',
  { detail: 'M9 13v1.5m6-1.5v1.5', tint: true, shade: 'M12 8V4H9.75' },
)

export const SettingsIcon = layeredIcon('SettingsIcon',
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

const folderFrame = 'M3.5 17.5V6a1.5 1.5 0 0 1 1.5-1.5h4.3L12 7h7a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5Z'

export const FolderIcon = layeredIcon('FolderIcon', `${folderFrame}M3.5 10H20.5`,
  { tint: 'M3.5 10H20.5v7.5A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5Z' },
)

export const FolderPlusIcon = layeredIcon('FolderPlusIcon', folderFrame,
  { tint: true, detail: 'M9.5 13h5M12 10.5v5' },
)

export const FilePlusIcon = layeredIcon('FilePlusIcon',
  'M5.25 3.75H15l5.5 5.5v9.25a1.75 1.75 0 0 1-1.75 1.75H5.25a1.75 1.75 0 0 1-1.75-1.75v-13a1.75 1.75 0 0 1 1.75-1.75Z',
  { tint: true, shade: 'M15 3.75v4a1.5 1.5 0 0 0 1.5 1.5h4', detail: 'M9.5 13.5h5M12 11v5' },
)

export const CodeIcon = layeredIcon('CodeIcon', 'm7.5 7.5-4.5 4.5 4.5 4.5m9-9 4.5 4.5-4.5 4.5',
  { shade: 'm13.5 5.75-3 12.5' },
)

export const PencilIcon = layeredIcon('PencilIcon',
  'm4.5 15.5 11-11a2.83 2.83 0 0 1 4 4l-11 11-5 1Z',
  { tint: true, shade: 'm13.75 6.25 4 4' },
)

export const MoreHorizontalIcon = layeredIcon('MoreHorizontalIcon', '',
  {
    shade: 'M5.5 4.75h13A2.75 2.75 0 0 1 21.25 7.5v9a2.75 2.75 0 0 1-2.75 2.75h-13a2.75 2.75 0 0 1-2.75-2.75v-9A2.75 2.75 0 0 1 5.5 4.75Z',
    strokeWidth: 2.2,
    solid: 'M8.75 12a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 1 1 2.5 0Zm4.5 0a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 1 1 2.5 0Zm4.5 0a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 1 1 2.5 0Z',
  },
)

export const FolderOpenIcon = layeredIcon('FolderOpenIcon',
  'm3.5 18.25 3-7a1.5 1.5 0 0 1 1.4-.95h12.5a1 1 0 0 1 .9 1.45l-2.8 5.75a2.5 2.5 0 0 1-2.25 1.4H4.2a.75.75 0 0 1-.7-.65Z',
  { shade: 'M3.5 18.25V6a1.5 1.5 0 0 1 1.5-1.5h4.3L12 7h5.5A1.5 1.5 0 0 1 19 8.5v1.8', tint: true },
)

export const ArchiveIcon = layeredIcon('ArchiveIcon',
  'M6 8h12a3 3 0 0 1 3 3v5.75a2.25 2.25 0 0 1-2.25 2.25H5.25A2.25 2.25 0 0 1 3 16.75V11a3 3 0 0 1 3-3Z',
  { detail: 'M4.5 8 6 5.75A1.75 1.75 0 0 1 7.5 5h9a1.75 1.75 0 0 1 1.5.75L19.5 8m-10 4a1.5 1.5 0 0 0 1.5 1.5h2a1.5 1.5 0 0 0 1.5-1.5', tint: true, shade: 'M7.5 5V4a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v1' },
)

export const LibraryIcon = layeredIcon('LibraryIcon',
  'M4.5 4h13.75A1.75 1.75 0 0 1 20 5.75v2A1.75 1.75 0 0 1 18.25 9.5H4.5A1.75 1.75 0 0 1 2.75 7.75v-2A1.75 1.75 0 0 1 4.5 4Z',
  {
    tint: true,
    shade: 'M10 12.75H6a2 2 0 0 0-2 2V18a2 2 0 0 0 2 2h13.25a2 2 0 0 0 2-2v-3.25a2 2 0 0 0-2-2h-4.5',
    detail: 'M10 9.5v7.25l2.375-1.6 2.375 1.6V9.5',
  },
)

export const BookOpenIcon = layeredIcon('BookOpenIcon',
  'M12 6C9.5 4.4 6 4 3 4.5v13c3-.5 6.5 0 9 2 2.5-2 6-2.5 9-2v-13c-3-.5-6.5-.1-9 1.5Zm0 0v13.5m3.25-10h2.5',
  { tint: 'M12 6c2.5-1.6 6-2 9-1.5v13c-3-.5-6.5 0-9 2Z', shade: 'M6.25 9.5H8.75m-2.5 3.5H8.75' },
)

export const OverviewIcon = layeredIcon('OverviewIcon',
  'M7.5 16v-4M12 16V9m4.5 7V5H20v11Z',
  { shade: 'M3 4v16h18', tint: 'M16.5 5H20v11h-3.5Z' },
)

export const ChartLineIcon = layeredIcon('ChartLineIcon',
  'm6.5 15 4.7-5 3 2.5L20.5 6m-4 0h4v4',
  { shade: 'M3 4v16h18' },
)

export const WalletIcon = layeredIcon('WalletIcon',
  'M19 8.5v-2A1.5 1.5 0 0 0 17.5 5H5a1.75 1.75 0 0 0 0 3.5h14.5A1.5 1.5 0 0 1 21 10v7.5A1.5 1.5 0 0 1 19.5 19H5A1.75 1.75 0 0 1 3.25 17.25V6.75M21 11.5h-4.5a2.25 2.25 0 0 0 0 4.5H21',
  { tint: 'M21 11.5h-4.5a2.25 2.25 0 0 0 0 4.5H21Z' },
)

export const CharactersIcon = layeredIcon('CharactersIcon',
  'M13 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM3 19a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5',
  { shade: 'M16 4.25a3.25 3.25 0 0 1 0 6.5M17.25 14a4.75 4.75 0 0 1 4 4.75', tint: 'M3 19a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5Z' },
)

export const TargetIcon = layeredIcon('TargetIcon',
  'M19 12a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
  { shade: 'M2.5 12h4m11 0h4m-9.5-9.5v4m0 11v4', solid: 'M14.3 12a2.3 2.3 0 1 1-4.6 0 2.3 2.3 0 0 1 4.6 0Z' },
)

export const MapPinIcon = layeredIcon('MapPinIcon',
  'M19 9.5C19 14 12 21 12 21S5 14 5 9.5a7 7 0 0 1 14 0Zm-4.75 0a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 0 1 4.5 0Z',
  { tint: 'M19 9.5C19 14 12 21 12 21V2.5a7 7 0 0 1 7 7Z' },
)

export const UpdatesIcon = layeredIcon('UpdatesIcon',
  'M6 9a6 6 0 0 1 12 0c0 2.6 1 3.8 2.4 6a1 1 0 0 1-.6 1.6 26 26 0 0 1-15.6 0 1 1 0 0 1-.6-1.6C5 12.8 6 11.6 6 9Z',
  { detail: 'M14.25 9.5a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 0 1 4.5 0Z', tint: true, shade: 'M8.75 17.75a3.5 3.5 0 0 0 6.5 0' },
)

const clockInk = 'M12 3.25a8.75 8.75 0 0 1 0 17.5m0-13.5v5l3.25 2'
const clockLayers = { shade: 'm8.5 4.1-.4.2M5.4 6.2l-.3.4M3.6 9.75l-.1.45m0 3.6.1.45m1.5 3.15.3.4m2.7 1.9.4.2' }

export const AlarmClockIcon = layeredIcon('AlarmClockIcon', clockInk, clockLayers)

export const ToolboxIcon = layeredIcon('ToolboxIcon',
  'M4.5 8h15A1.5 1.5 0 0 1 21 9.5v9A1.5 1.5 0 0 1 19.5 20h-15A1.5 1.5 0 0 1 3 18.5v-9A1.5 1.5 0 0 1 4.5 8Zm3.5 0V5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v3',
  { shade: 'M3 12.75h18', solid: 'M9.5 11.25h5v3.75h-5Z' },
)

export const MegaphoneIcon = layeredIcon('MegaphoneIcon',
  'M10 8.5 18 4v16l-8-4.5H5a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h5Zm0 0v7m-4 0 1 4h3l-1-4',
  { shade: 'M21 9l1.25-.75M21 15l1.25.75', tint: 'm10 8.5 8-4.5v16l-8-4.5Z' },
)

export const CalendarIcon = layeredIcon('CalendarIcon',
  'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2.5-2.5V7m9-4.5V7M3 9h18',
  { tint: 'M5 5h14a2 2 0 0 1 2 2v2H3V7a2 2 0 0 1 2-2Z', solid: 'M10 12.5h4v4h-4Z' },
)

export const CalculatorIcon = layeredIcon('CalculatorIcon',
  'M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM8 6.5h8v3H8Z',
  { tint: 'M8 6.5h8v3H8Z', solid: 'M8 12.5h2.5V15H8Zm5.5 0H16V15h-2.5ZM8 16.5h2.5V19H8Zm5.5 0H16V19h-2.5Z' },
)

const sidebarFrame = 'M4.4 4.5h15.2A2.4 2.4 0 0 1 22 6.9v10.2a2.4 2.4 0 0 1-2.4 2.4H4.4A2.4 2.4 0 0 1 2 17.1V6.9a2.4 2.4 0 0 1 2.4-2.4Z'

export const SidebarToggleIcon = layeredIcon('SidebarToggleIcon', '', {
  shade: sidebarFrame,
  solid: 'M6.9 7.5h1.2a.9.9 0 0 1 .9.9v7.2a.9.9 0 0 1-.9.9H6.9a.9.9 0 0 1-.9-.9V8.4a.9.9 0 0 1 .9-.9Z',
})

export const DashboardIcon = layeredIcon('DashboardIcon',
  'M9.5 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm0 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm0-10h11m-11 10h11',
  { tint: 'M9.5 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm0 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z' },
)

export const StatusIcon = layeredIcon('StatusIcon',
  'M13.5 3.5a8.65 8.65 0 0 1 0 17m1.75-8.5a3.25 3.25 0 1 1-6.5 0 3.25 3.25 0 0 1 6.5 0Z',
  { shade: 'M10.5 3.5a8.65 8.65 0 0 0 0 17' },
)

export const ActivityIcon = layeredIcon('ActivityIcon',
  'M6.5 12 9 6l4 12 2.5-6h2.75',
  { shade: 'M2.5 12h4', solid: 'M22 12a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0Z' },
)

export const WorkspaceIcon = layeredIcon('WorkspaceIcon',
  'm12 2.5 8.5 5v9l-8.5 5-8.5-5v-9Zm-8.5 5 8.5 5 8.5-5M12 12.5v9m4-11.35L7.5 5.15',
  { tint: 'm12 12.5 8.5-5v9l-8.5 5Z' },
)

export const SharedProjectsIcon = layeredIcon('SharedProjectsIcon',
  'M10 4.5h8.5a1 1 0 0 1 1 1V14m-5.5 5.5H5.5a1 1 0 0 1-1-1V10m3 6.5 8.5-8.5m-4.25.75 4.25-.75-.75 4.25',
  { shade: 'M10 4.5v2m9.5 7.5h-2M14 19.5v-2M4.5 10h2' },
)

export const ExploreIcon = layeredIcon('ExploreIcon',
  'M14.75 20.5A9 9 0 1 1 21 11.75m-8.5 0 3 7.75 1.4-3.5 3.6-1.5-8-2.75Z',
  { shade: 'M4 8.5h5l1.25-2.75V3.5m-5 13 3.5-2.25v-2.5h2', tint: 'm12.5 11.75 3 7.75 1.4-3.5 3.6-1.5Z' },
)

export const ReviewIcon = layeredIcon('ReviewIcon',
  'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3v-3a1 1 0 0 1-1-1V6a2 2 0 0 1 2-2Z',
  { detail: 'M8.5 11.5l2.35 2.35L15.5 9', tint: true },
)

export const RailShareIcon = layeredIcon('RailShareIcon',
  'M8.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm12-6.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm0 13a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
  { shade: 'm8.1 10.7 7.8-3.9m-7.8 6.5 7.8 3.9' },
)

export const ServersIcon = layeredIcon('ServersIcon',
  'M5 4h14a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm0 10h14a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2ZM6.5 7H8m-1.5 10H8',
  { tint: 'M5 14h14a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2Z' },
)

export const RecentIcon = layeredIcon('RecentIcon', clockInk, clockLayers)
