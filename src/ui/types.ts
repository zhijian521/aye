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
