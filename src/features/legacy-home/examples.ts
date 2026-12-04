import {
  ActivityIcon, ArchiveIcon, DashboardIcon, ExploreIcon, LibraryIcon,
  RecentIcon, ReviewIcon, ServersIcon, SharedProjectsIcon, StatusIcon,
  UpdatesIcon,
} from '../../ui/icons'
import type { DocumentNode, NavigationGroup, TabItem } from '../../ui'

export const legacyNavigation: readonly NavigationGroup[] = [
  { label: 'Projects', items: [
    { id: 'dashboard', label: 'Dashboard', icon: DashboardIcon, count: 0 },
    { id: 'library', label: 'Library', icon: LibraryIcon },
    { id: 'shared', label: 'Shared Projects', icon: SharedProjectsIcon },
  ] },
  { label: 'Status', items: [
    { id: 'new', label: 'New', icon: StatusIcon, count: 3 },
    { id: 'updates', label: 'Updates', icon: UpdatesIcon, count: 2 },
    { id: 'review', label: 'Team Review', icon: ReviewIcon },
  ] },
  { label: 'History', items: [
    { id: 'recent', label: 'Recently Edited', icon: RecentIcon },
    { id: 'archive', label: 'Archive', icon: ArchiveIcon },
  ] },
  { label: 'More', items: [
    { id: 'explore', label: 'Explore', icon: ExploreIcon },
    { id: 'activity', label: 'Activity', icon: ActivityIcon },
    { id: 'servers', label: 'Servers', icon: ServersIcon },
  ] },
]

export const initialDocuments: readonly DocumentNode[] = [
  { id: 'system', label: "System Management's", count: 12, children: [
    { id: 'year', label: "2025 Update's", count: 2, children: [
      { id: 'hiring', label: 'Hiring Process', count: 4 },
      { id: 'billing', label: 'Billing Process', count: 3 },
    ] },
    { id: 'fundamentals', label: 'Fundimentals', count: 4 },
    { id: 'off-grid', label: 'Off Grid Servers', count: 5 },
  ] },
]

export const executionTabs: readonly TabItem[] = [
  { id: 'workflows', label: 'Workflows' },
  { id: 'permissions', label: 'Permissions' },
  { id: 'logs', label: 'Execution Logs' },
]

export const executionRecords: Record<string, readonly string[]> = {
  workflows: ['Hiring Process', 'Billing Process', 'Server Maintenance'],
  permissions: ['Workspace Admin', 'Project Editor', 'Team Viewer'],
  logs: ['Hiring Process · Completed', 'Billing Process · Completed', 'Server Maintenance · Pending'],
}
