<script setup lang="ts">
import { computed, ref } from 'vue'
import type { CharacterProfile, CharacterStore } from '../../../contracts/characters'
import type { GoalRecord } from '../../../contracts/goals'
import { formatDateKey, t } from '../../../localization'
import { paginationLabels } from '../../../localization/pagination'
import { Dialog, Pagination, SegmentedControl, SurfacePanel } from '../../../ui'
import CharacterHistory from '../characters/CharacterHistory.vue'
import { adjustmentBalances, formatHundredths } from './progress'

const props = defineProps<{ records: GoalRecord[]; characters: CharacterProfile[]; characterStore: CharacterStore }>()
const open = defineModel<boolean>('open', { required: true })
const tab = ref(
    props.records.some((record) => record.adjustments.length) || !props.characters.length ? 'logs' : 'characters',
)
const tabs = computed(() => [
    { value: 'logs', label: t('fantasy.goals.manualHistory') },
    { value: 'characters', label: t('fantasy.roster.history') },
])
const roles = computed(() => props.characters.map((profile) => profile.draft))
const logs = computed(() =>
    props.records
        .flatMap((record) => {
            const { draft } = record
            return draft.kind === 'manual' ? adjustmentBalances(record).map((item) => ({ ...item, goal: draft })) : []
        })
        .sort((a, b) => (b.occurredOn ?? '').localeCompare(a.occurredOn ?? '')),
)
const page = ref(1)
const size = 12
const pages = computed(() => Math.ceil(logs.value.length / size))
const visible = computed(() => logs.value.slice((page.value - 1) * size, page.value * size))
</script>

<template>
    <Dialog
        class="all-history"
        v-model:open="open"
        :title="t('fantasy.goals.allHistory')"
        :close-label="t('common.closeDialog')"
        size="lg"
    >
        <div class="history">
            <SegmentedControl v-model="tab" :label="t('fantasy.goals.allHistory')" :options="tabs" />
            <template v-if="tab === 'logs'">
                <span v-if="!visible.length" class="muted">{{ t('fantasy.goals.noLogs') }}</span>
                <ul v-else class="logs">
                    <SurfacePanel
                        v-for="row in visible"
                        :key="JSON.stringify([row.goal.id, row.id])"
                        as="li"
                        variant="quiet"
                        class="log"
                    >
                        <div>
                            <span>{{ row.goal.name }}</span>
                            <small
                                >{{ formatHundredths(row.before) }} → {{ formatHundredths(row.balance) }}
                                {{ row.goal.unit }}</small
                            >
                            <small v-if="row.note">{{ row.note }}</small>
                        </div>
                        <div class="amount">
                            <span
                                >{{ row.deltaHundredths > 0 ? '+' : '' }}{{ formatHundredths(row.deltaHundredths) }}
                                {{ row.goal.unit }}</span
                            >
                            <small v-if="row.occurredOn">{{ formatDateKey(row.occurredOn) }}</small>
                        </div>
                    </SurfacePanel>
                </ul>
                <Pagination
                    v-if="pages > 1"
                    v-model="page"
                    :page-count="pages"
                    size="sm"
                    :label="t('fantasy.goals.manualHistory')"
                    v-bind="paginationLabels"
                />
            </template>
            <CharacterHistory
                v-else-if="roles.length"
                :initial="roles[0].id"
                :roles="roles"
                :store="characterStore"
                name-only
            />
            <span v-else class="muted">{{ t('fantasy.goals.noRoles') }}</span>
        </div>
    </Dialog>
</template>

<style scoped>
.history,
.logs {
    display: grid;
    gap: var(--zj-space-3, 12px);
}
.all-history.is-lg {
    --_dialog-width: 65rem;
}
.history {
    min-inline-size: 0;
    justify-items: start;
    grid-template-columns: minmax(0, 1fr);
}
.history > :not(:first-child) {
    justify-self: stretch;
}
.logs {
    list-style: none;
    margin: 0;
    padding: 0;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 410px), 1fr));
}
.log {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, auto);
    gap: var(--zj-space-3, 12px);
    padding: var(--zj-space-3, 12px);
    overflow-wrap: anywhere;
}
.amount {
    text-align: end;
    font-variant-numeric: tabular-nums;
}
small,
.muted {
    display: block;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
}
</style>
