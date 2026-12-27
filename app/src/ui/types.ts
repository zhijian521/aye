import type { Component, VNode } from 'vue'

export interface NavigationItem {
    id: string
    label: string
    icon: Component
    count?: number
}

export interface ActionMenuItem {
    disabled?: boolean
    id: string
    label: string
    icon?: Component
}

export interface NavigationGroup {
    label?: string
    items: readonly NavigationItem[]
}

export interface RailFlyoutMenu {
    title: string
    groups: readonly NavigationGroup[]
    selected?: string
    icon?: Component
    closeLabel?: string
    pinOnClick?: boolean
    renderContent?: (context: { open: boolean; close: () => void }) => VNode | null
}

export interface ContextMenuItem extends ActionMenuItem {
    checked?: boolean
    hint?: string
    divider?: boolean
    danger?: boolean
    shortcut?: string
}

export interface DocumentNode {
    id: string
    label: string
    kind?: 'folder' | 'document'
    count?: number
    icon?: Component
    description?: string
    children?: readonly DocumentNode[]
}

export interface TabItem {
    id: string
    label: string
}

export interface SelectOption {
    value: string
    label: string
    disabled?: boolean
}

export interface ShortcutItem {
    id: string
    label: string
    icon?: Component
    description?: string
    /** 有操作时直接执行，不再按 id 跳转页面。 */
    run?: () => void
}

export interface SegmentOption {
    value: string
    label: string
    icon?: Component
    disabled?: boolean
}

export type StatusTone = 'neutral' | 'success' | 'pending' | 'warning' | 'danger'

export interface ActivityMark {
    id: string
    label: string
    state: 'normal' | 'issue' | 'missing'
}

export interface MetricBreakdownItem {
    id: string
    label: string
    value: string | number
}

export interface MetricComparison {
    value: string | number
    baseline: string
    direction: 'up' | 'down' | 'flat'
    tone?: StatusTone
}

export interface TrendPoint {
    id: string
    label: string
    tickLabel?: string
    line: number | null
    bar: number | null
}

export interface DotDistributionPoint {
    id: string
    label: string
    tickLabel?: string
    actual: number | null
    planned: number | null
    current?: boolean
    event?: string
}

export interface DataTableColumn {
    key: string
    label: string
    numeric?: boolean
}

export interface DataTableRow {
    id: string | number
    cells: Readonly<Record<string, string | number | null | undefined>>
}
