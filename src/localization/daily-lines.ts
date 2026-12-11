import type { MessageKey } from './index'

// Order is shared by every locale so the daily message stays the same on language changes.
export const dailyLineKeys = [
  'home.line.1', 'home.line.2', 'home.line.3', 'home.line.4', 'home.line.5', 'home.line.6',
  'home.line.7', 'home.line.8', 'home.line.9', 'home.line.10', 'home.line.11', 'home.line.12',
  'home.line.13', 'home.line.14', 'home.line.15', 'home.line.16', 'home.line.17', 'home.line.18',
  'home.line.19', 'home.line.20', 'home.line.21', 'home.line.22', 'home.line.23', 'home.line.24',
  'home.line.25', 'home.line.26', 'home.line.27', 'home.line.28', 'home.line.29', 'home.line.30',
  'home.line.31', 'home.line.32', 'home.line.33', 'home.line.34', 'home.line.35', 'home.line.36',
] as const satisfies readonly MessageKey[]
