<script setup lang="ts">
import { computed } from 'vue'

import { t } from '../../../localization'
import { Button, ProgressIndicator } from '../../../ui'
import { goalGap } from './goal-options'
import type { ProgressRow } from './progress'

const props = defineProps<{ row: ProgressRow; name: string; label: string; emblem?: string; editable?: boolean }>()
const emit = defineEmits<{ edit: [] }>()
const status = computed(() =>
    t(props.row.state === 'inactive' ? `fantasy.goals.${props.row.reason}` : `fantasy.goals.${props.row.state}`),
)
</script>

<template>
    <div class="member">
        <Button
            v-if="editable"
            class="member-action"
            size="sm"
            variant="ghost"
            aria-haspopup="dialog"
            :title="name"
            @click="emit('edit')"
        >
            <img v-if="emblem" :src="emblem" alt="" /><span>{{ name }}</span>
        </Button>
        <span v-else>{{ name }}</span>
        <ProgressIndicator
            :missing-label="status"
            :label="label"
            :percent="row.percent"
            :value-text="row.value === null ? status : `${row.value} / ${row.target}`"
        />
        <span class="amount" :title="row.value === null ? status : goalGap(row.value, row.target)"
            >{{ row.value ?? '—' }} / {{ row.target }}</span
        >
    </div>
</template>

<style scoped>
.member {
    display: grid;
    grid-template-columns: minmax(0, 0.9fr) minmax(60px, 1.1fr) 65px;
    align-items: center;
    gap: 8px;
    font-size: var(--zj-text-control);
}
.member-action {
    justify-content: start;
    padding: 2px 0;
    gap: 5px;
    text-align: start;
    font-size: inherit;
}
.member-action img {
    flex: none;
    inline-size: 18px;
    block-size: 18px;
}
.member-action span {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
}
.amount {
    text-align: end;
}
</style>
