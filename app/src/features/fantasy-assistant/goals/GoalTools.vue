<script setup lang="ts">
import { t } from '../../../localization'
import { Button } from '../../../ui'
import { ChartColumnIcon, HistoryIcon, PencilIcon } from '../../../ui/icons'

defineProps<{ working: boolean; manual?: boolean; historyDisabled?: boolean }>()
const emit = defineEmits<{ edit: []; history: []; resources: [] }>()
</script>

<template>
    <div class="goal-tools">
        <Button size="sm" variant="ghost" :disabled="working" aria-haspopup="dialog" @click="emit('edit')">
            <template #icon><PencilIcon class="zj-icon" /></template>{{ t('fantasy.goals.edit') }}
        </Button>
        <Button
            v-if="!manual"
            size="sm"
            variant="ghost"
            :disabled="working"
            aria-haspopup="dialog"
            @click="emit('resources')"
        >
            <template #icon><ChartColumnIcon class="zj-icon" /></template>{{ t('fantasy.goals.resourceDetails') }}
        </Button>
        <Button
            size="sm"
            variant="ghost"
            :disabled="working || historyDisabled"
            aria-haspopup="dialog"
            @click="emit('history')"
        >
            <template #icon><HistoryIcon class="zj-icon" /></template
            >{{ t(manual ? 'fantasy.goals.history' : 'fantasy.roster.history') }}
        </Button>
        <slot />
    </div>
</template>

<style scoped>
.goal-tools {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
}
</style>
