import { invoke } from '@tauri-apps/api/core'

import type { GoalStore } from '../contracts/goals'

export const desktopGoalStore: GoalStore = {
  list: () => invoke('list_goals'),
  create: (draft) => invoke('create_goal', { draft }),
  adjust: (goalId, adjustment) => invoke('adjust_goal', { goalId, adjustment }),
  removeAdjustment: (goalId, adjustmentId) => invoke('remove_goal_adjustment', { goalId, adjustmentId }),
  remove: (id) => invoke('remove_goal', { id }),
}
