import type { Component } from 'vue'

export interface NavigationItem {
  id: string
  label: string
  icon: Component
  count?: number
}

export interface NavigationGroup {
  label: string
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
