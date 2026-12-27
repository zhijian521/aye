import type { FantasyRequest } from './fantasy-space'

import type { GoalStore } from '../contracts/goals'

export function desktopGoalStore(invoke: FantasyRequest, spaceId?: string): GoalStore {
    return {
        spaceId,
        list: () => invoke('list_goals'),
        create: (draft) => invoke('create_goal', { draft }),
        edit: (draft, previous) => invoke('edit_goal', { draft, previous }),
        updateProgress: (goalId, updates) => invoke('update_goal_progress', { goalId, updates }),
        adjust: (goalId, adjustment) => invoke('adjust_goal', { goalId, adjustment }),
        removeAdjustment: (goalId, adjustmentId) => invoke('remove_goal_adjustment', { goalId, adjustmentId }),
        remove: (id) => invoke('remove_goal', { id }),
    }
}
