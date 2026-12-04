import { defineComponent, h } from 'vue'

type IconPath = string | { d: string; opacity?: number; 'stroke-dasharray'?: string }

function outlineIcon(name: string, ...paths: IconPath[]) {
  return defineComponent({
    name,
    setup: () => () => h('svg', {
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    }, paths.map((path) => h('path', typeof path === 'string' ? { d: path } : path))),
  })
}

export const SettingsIcon = outlineIcon('SettingsIcon',
  'M10.1 2.4q.2-1 1.2-1h1.4q1 0 1.2 1l.4 2.4q.8.2 1.5.6l2-1.4q.8-.5 1.5.2l1 1q.7.7.2 1.5l-1.4 2q.4.8.6 1.5l2.4.4q1 .2 1 1.2v1.4q0 1-1 1.2l-2.4.4q-.2.8-.6 1.5l1.4 2q.5.8-.2 1.5l-1 1q-.7.7-1.5.2l-2-1.4q-.7.4-1.5.6l-.4 2.4q-.2 1-1.2 1h-1.4q-1 0-1.2-1l-.4-2.4q-.8-.2-1.5-.6l-2 1.4q-.8.5-1.5-.2l-1-1q-.7-.7-.2-1.5l1.4-2q-.4-.7-.6-1.5l-2.4-.4q-1-.2-1-1.2V12q0-1 1-1.2l2.4-.4q.2-.7.6-1.5l-1.4-2q-.5-.8.2-1.5l1-1q.7-.7 1.5-.2l2 1.4q.7-.4 1.5-.6Z',
  'M15.3 12a3.3 3.3 0 1 1-6.6 0 3.3 3.3 0 0 1 6.6 0Z',
)

export const FolderIcon = outlineIcon('FolderIcon',
  'M3.6 5.1h5.3l2.4 2.1h8q1.3 0 1.3 1.3v9.6q0 1.3-1.3 1.3H3.6q-1.3 0-1.3-1.3V6.4q0-1.3 1.3-1.3Z',
  'M2.3 11h18.3',
)

export const FolderOpenIcon = outlineIcon('FolderOpenIcon',
  'M2.2 18.9V6.4q0-1.3 1.3-1.3h5.6l2.3 2.1h6.9q1.3 0 1.3 1.3v2.4',
  'm2.2 18.9 3.1-6.6q.7-1.4 2.1-1.4h12.8q1.8 0 1.1 1.6l-2.6 5.4q-.5 1-1.8 1H2.2Z',
)

export const HomeIcon = outlineIcon('HomeIcon',
  'm2.5 8.6 8.8-6.7a1 1 0 0 1 1.4 0l8.8 6.7q.7.5.7 1.4v10.7q0 1.5-1.5 1.5h-5.4v-5.6a3.3 3.3 0 0 0-6.6 0v5.6H3.3q-1.5 0-1.5-1.5V10q0-.9.7-1.4Z',
)

export const ExploreIcon = outlineIcon('ExploreIcon',
  'M12.6 22A10 10 0 1 1 22 11',
  'm14.3 2.3.3 2.7-2.2 1.4.7 2.2-2.1.5L9.3 7.8H7l-1.4 1.5.9 2.1 3.3.3 1.4 2.1-.7 1.3 1.2 3 1.7.8v2.9M2.1 10.5l2.5 1.8 1.8.1',
  'm14 12 8.3 4-4.2 1-1 4.3L14 12Zm4.2 5.1 3.7 3.7',
)

export const ActivityIcon = outlineIcon('ActivityIcon',
  'M12 1.4 14.7 9l7.9 3-7.9 2.7-2.7 7.9-3-7.9L1.4 12 9 9 12 1.4Z',
)

export const RailShareIcon = outlineIcon('RailShareIcon',
  'm8.9 10.6 6.3-3.4m-6.3 6.1 6.3 3.5M9 12a2.6 2.6 0 1 1-5.2 0A2.6 2.6 0 0 1 9 12Zm11.1-6.2a2.6 2.6 0 1 1-5.2 0 2.6 2.6 0 0 1 5.2 0Zm0 12.4a2.6 2.6 0 1 1-5.2 0 2.6 2.6 0 0 1 5.2 0Z',
)

export const ServersIcon = outlineIcon('ServersIcon',
  'M5 3.7h14q1.6 0 1.6 1.6v3.1Q20.6 10 19 10H5q-1.6 0-1.6-1.6V5.3q0-1.6 1.6-1.6Zm0 10.2h14q1.6 0 1.6 1.6v3.1q0 1.6-1.6 1.6H5q-1.6 0-1.6-1.6v-3.1q0-1.6 1.6-1.6Z',
  'M7 6.9h1.8M7 17.1h1.8',
)

export const WorkspaceIcon = outlineIcon('WorkspaceIcon',
  'm12 1.6 9.3 5.2v10.4L12 22.4l-9.3-5.2V6.8L12 1.6Zm-9.3 5.2L12 12l9.3-5.2M12 12v10.4',
  'm7.4 4.2 4.6 2.7 4.7-2.7m-14 7.2 4.7 2.7v5.7m13.9-8.4-4.6 2.7v5.7',
)

export const DashboardIcon = outlineIcon('DashboardIcon',
  'M10.2 7.2h9.6m-9.6 9.6h9.6M10.2 7.2a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm0 9.6a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
)

export const LibraryIcon = outlineIcon('LibraryIcon',
  'M3 3h14.7q1.7 0 1.7 1.7v2.4q0 1.3-1.3 1.3H3q-1.4 0-1.4-1.4V4.4Q1.6 3 3 3Zm3 5.4v4.8m9.9-4.8v4.8m2.2-4.8h2.2q1.7 0 1.7 1.6v2.5q0 1.2-1.2 1.2h-6M4.2 13.2h5.2m-5.2 0q-1.6 0-1.6 1.6v3.5q0 1.6 1.6 1.6H19q1.5 0 1.5-1.5v-4.7m-16.3-.5v6.7',
  'M9.4 8.4v8.7l2.9-2 2.9 2V8.4',
)

export const SharedProjectsIcon = outlineIcon('SharedProjectsIcon',
  'M13.6 8.2v-4q0-1.7 1.7-1.7H20q1.5 0 1.5 1.5v6.7q0 1.5-1.5 1.5h-5.2M9 10.8H4.3q-1.6 0-1.6 1.6v6.9q0 1.6 1.6 1.6h5.3q1.5 0 1.5-1.5v-3.1',
  'm7.3 13.8 7.7-4-3.3 7.8-1.7-2.7-2.7-1.1Zm2.7 1.1-3.2 3.2',
)

export const StatusIcon = outlineIcon('StatusIcon',
  { d: 'M11.8 1.6a10.4 10.4 0 0 0 0 20.8', opacity: .35 },
  'M12.3 1.6a10.4 10.4 0 0 1 0 20.8M15.8 12a3.8 3.8 0 1 1-7.6 0 3.8 3.8 0 0 1 7.6 0Z',
)

export const UpdatesIcon = outlineIcon('UpdatesIcon',
  'M12 2.3c-4.4 0-7.2 2.8-7.3 7.4 0 2.7-.7 3.7-2.1 5.3q-1.4 1.8.8 2.6c2.1.8 5.5 1.2 8.6 1.2s6.5-.4 8.6-1.2q2.2-.8.8-2.6c-1.4-1.6-2.1-2.6-2.1-5.3-.1-4.6-2.9-7.4-7.3-7.4Z',
  'M7.6 18.5q1.2 3.1 4.4 3.1t4.4-3.1M14.3 8.6a2.3 2.3 0 1 1-4.6 0 2.3 2.3 0 0 1 4.6 0Z',
)

export const ReviewIcon = outlineIcon('ReviewIcon',
  'M13.3 6.6a4.1 4.1 0 1 1-8.2 0 4.1 4.1 0 0 1 8.2 0ZM1.6 21.1a7.2 7.2 0 0 1 7.6-7.2 7.2 7.2 0 0 1 7.6 7.2m.1-18.6a4.1 4.1 0 0 1 0 8.2m1.5 3.5a7.2 7.2 0 0 1 4.1 6.9',
)

export const RecentIcon = outlineIcon('RecentIcon',
  'M12 1.5a10.5 10.5 0 1 1 0 21M12 5.3v6.9l4.1 2',
  { d: 'M9.2 22.1a10.5 10.5 0 0 1 0-20.2', 'stroke-dasharray': '.65 2.75' },
)

export const ArchiveIcon = outlineIcon('ArchiveIcon',
  'M4 7.9 6 5.1h12l2 2.8m-13-2.8 1.2-2h7.6l1.2 2M4 7.9h16q2.2 0 2.2 2.2v7.6q0 2.4-2.4 2.4H4.2q-2.4 0-2.4-2.4v-7.6q0-2.2 2.2-2.2Z',
  'M8.5 12.8q.4 1.4 1.8 1.4h3.4q1.4 0 1.8-1.4',
)

export const SidebarToggleIcon = outlineIcon('SidebarToggleIcon',
  'M19.3 5H4.7q-1.7 0-1.7 1.7v10.6Q3 19 4.7 19h14.6q1.7 0 1.7-1.7V6.7Q21 5 19.3 5ZM6.7 8v8',
)
