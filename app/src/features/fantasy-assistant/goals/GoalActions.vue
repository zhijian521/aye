<script setup lang="ts">
import { computed } from 'vue'
import type { GoalRecord } from '../../../contracts/goals'
import { t } from '../../../localization'
import { IconButton, vTooltip } from '../../../ui'
import { HistoryIcon, PencilIcon, PlusIcon } from '../../../ui/icons'

const props = defineProps<{ record: GoalRecord; disabled: boolean; hasMember: boolean }>()
const emit = defineEmits<{ update: []; history: [] }>()
const manual = computed(() => props.record.draft.kind === 'manual')
const updateLabel = computed(() => t(manual.value ? 'fantasy.goals.adjust' : 'fantasy.goals.update'))
const historyLabel = computed(() =>
    manual.value ? t('fantasy.goals.logs', { count: props.record.adjustments.length }) : t('fantasy.roster.history'),
)
</script>

<template>
    <div class="goal-actions">
        <IconButton
            v-tooltip="updateLabel"
            :label="updateLabel"
            :icon="manual ? PlusIcon : PencilIcon"
            size="sm"
            aria-haspopup="dialog"
            :disabled="disabled"
            @click="emit('update')"
        />
        <IconButton
            v-tooltip="historyLabel"
            :label="historyLabel"
            :icon="HistoryIcon"
            size="sm"
            aria-haspopup="dialog"
            :disabled="disabled || (!manual && !hasMember)"
            @click="emit('history')"
        />
    </div>
</template>

<style scoped>
.goal-actions {
    display: flex;
    flex: none;
    justify-content: center;
}
</style>
