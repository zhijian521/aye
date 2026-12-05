import type { Component } from 'vue'

export interface NavigationItem {
  id: string
  label: string
  icon: Component
  count?: number
}

export interface NavigationGroup {
  label?: string
  items: readonly NavigationItem[]
}

export interface RailFlyoutMenu {
  title: string
  groups: readonly NavigationGroup[]
  selected?: string
}

export interface DocumentNode {
  id: string
  label: string
  count?: number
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

export interface MetricComparison {
  value: string | number
  baseline: string
  direction: 'up' | 'down' | 'flat'
  tone?: StatusTone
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

export interface BarChartPoint {
  id: string
  label: string
  value: number | null
}
