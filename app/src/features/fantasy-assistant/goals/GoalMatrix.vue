<script setup lang="ts">
import type { CharacterProfile } from '../../../contracts/characters'
import { t } from '../../../localization'
import { Button, ProgressIndicator, SurfacePanel } from '../../../ui'
import { CheckIcon } from '../../../ui/icons'
import GoalActions from './GoalActions.vue'
import { schoolEmblems } from '../game-asset-catalog'
import { resourceAmount, type Estimate } from './goal-resources'
import { goalSubtitle } from './goal-options'
import GoalSymbol from './GoalSymbol.vue'
import { formatHundredths, type GoalEntry } from './progress'

defineProps<{
    entries: GoalEntry[]
    characters: CharacterProfile[]
    labels: Map<string, string>
    costs: Map<string, Estimate>
    focused: string
    disabled: boolean
}>()
const emit = defineEmits<{
    focus: [id: string]
    detail: [entry: GoalEntry, member?: string]
    history: [entry: GoalEntry]
    resources: [entry: GoalEntry]
}>()

function cell(entry: GoalEntry, id: string) {
    const row = entry.rule?.rows.find((value) => value.id === id)
    if (row) {
        return {
            editable: row.state !== 'inactive',
            percent: row.percent,
            done: row.state === 'met',
            text: row.value ?? t(`fantasy.goals.${row.reason ?? 'unknown'}`),
            hint: row.value === null ? undefined : `${row.value} / ${row.target}`,
        }
    }
    const group = entry.combo?.groups.find((value) => value.id === id)
    if (group?.applicable)
        return {
            editable: true,
            percent: (group.met / group.applicable) * 100,
            done: group.met === group.applicable,
            text: `${group.met} / ${group.applicable}`,
        }
    if (group) return { editable: false, percent: null, done: false, text: t('fantasy.goals.inactive') }
}
</script>

<template>
    <SurfacePanel variant="raised" class="matrix fantasy-panel">
        <table>
            <thead>
                <tr>
                    <th scope="col" class="project-column">{{ t('fantasy.goals.field') }}</th>
                    <th v-if="!characters.length" scope="col">{{ t('fantasy.goals.recordedProgress') }}</th>
                    <th
                        v-for="{ draft } in characters"
                        :key="draft.id"
                        scope="col"
                        class="character-column"
                        :class="{ focused: focused === draft.id }"
                    >
                        <Button
                            size="sm"
                            variant="ghost"
                            class="member"
                            :aria-pressed="focused === draft.id"
                            :title="draft.name"
                            @click="emit('focus', draft.id)"
                        >
                            <img v-if="schoolEmblems.has(draft.school)" :src="schoolEmblems.get(draft.school)" alt="" />
                            <span>{{ draft.name }}</span>
                        </Button>
                    </th>
                    <th scope="col">{{ t('fantasy.goals.matrixProgress') }}</th>
                    <th scope="col">{{ t('fantasy.goals.matrixMoney') }}</th>
                    <th scope="col">{{ t('fantasy.goals.matrixActions') }}</th>
                </tr>
            </thead>
            <tbody>
                <tr v-for="entry in entries" :key="entry.record.draft.id">
                    <th scope="row" class="project-column">
                        <Button
                            class="subject"
                            variant="ghost"
                            :disabled="disabled"
                            aria-haspopup="dialog"
                            @click="emit('detail', entry)"
                        >
                            <GoalSymbol :entry="entry" />
                            <span
                                ><span class="goal-name">{{ entry.record.draft.name }}</span
                                ><small>{{ goalSubtitle(entry) }}</small></span
                            >
                        </Button>
                    </th>
                    <td v-if="entry.record.draft.kind === 'manual'" :colspan="characters.length || 1">
                        <Button
                            class="balance"
                            size="sm"
                            variant="ghost"
                            :disabled="disabled"
                            @click="emit('detail', entry)"
                        >
                            <span>{{
                                t('fantasy.goals.balance', {
                                    kind: t(`fantasy.goals.${entry.category}`),
                                    current: formatHundredths(entry.record.progressHundredths),
                                    target: formatHundredths(entry.record.draft.targetHundredths),
                                    unit: entry.record.draft.unit,
                                })
                            }}</span>
                            <ProgressIndicator aria-hidden="true" :percent="entry.percent" label="" />
                        </Button>
                    </td>
                    <td v-else-if="!characters.length">
                        <small>{{ t('fantasy.goals.missing') }}</small>
                    </td>
                    <template v-else>
                        <td v-for="{ draft } in characters" :key="draft.id" :class="{ focused: focused === draft.id }">
                            <template v-for="value in [cell(entry, draft.id)]" :key="draft.id">
                                <Button
                                    v-if="value?.editable"
                                    class="cell"
                                    size="sm"
                                    variant="ghost"
                                    :disabled="disabled"
                                    :title="value?.hint"
                                    :aria-label="
                                        t('fantasy.goals.cellLabel', {
                                            name: draft.name,
                                            goal: entry.record.draft.name,
                                            value: value?.text ?? '',
                                        })
                                    "
                                    aria-haspopup="dialog"
                                    @click="emit('detail', entry, draft.id)"
                                >
                                    <span class="cell-value" :class="{ unknown: value.percent === null }"
                                        >{{ value?.text }}<CheckIcon v-if="value?.done" class="zj-icon met"
                                    /></span>
                                    <ProgressIndicator aria-hidden="true" :percent="value?.percent ?? 0" label="" />
                                </Button>
                                <small v-else>{{ value?.text ?? '—' }}</small>
                            </template>
                        </td>
                    </template>
                    <td>
                        <Button
                            class="ring-action"
                            variant="ghost"
                            :disabled="disabled"
                            aria-haspopup="dialog"
                            @click="emit('detail', entry)"
                            :aria-label="
                                t('fantasy.goals.total', { name: entry.record.draft.name }) +
                                ' · ' +
                                entry.percent +
                                '%'
                            "
                        >
                            <ProgressIndicator
                                class="ring-total"
                                shape="ring"
                                :percent="entry.percent"
                                :label="t('fantasy.goals.total', { name: entry.record.draft.name })"
                            />
                        </Button>
                    </td>
                    <td>
                        <Button
                            v-if="costs.get(entry.record.draft.id)?.totals.money"
                            size="sm"
                            variant="ghost"
                            class="money"
                            :disabled="disabled"
                            :title="t('fantasy.goals.resourceDetails')"
                            @click="emit('resources', entry)"
                        >
                            {{ resourceAmount('money', costs.get(entry.record.draft.id)!.totals.money, true)
                            }}<sup
                                v-if="
                                    costs.get(entry.record.draft.id)?.missing ||
                                    costs.get(entry.record.draft.id)?.unsupported
                                "
                                >*</sup
                            >
                        </Button>
                        <small v-else>{{ entry.completed ? t('fantasy.goals.met') : '—' }}</small>
                    </td>
                    <td>
                        <GoalActions
                            :record="entry.record"
                            :disabled="disabled"
                            :has-member="entry.record.draft.memberIds.some((id) => labels.has(id))"
                            @update="emit('detail', entry)"
                            @history="emit('history', entry)"
                        />
                    </td>
                </tr>
            </tbody>
        </table>
    </SurfacePanel>
</template>

<style scoped>
.matrix {
    /* 固定列与滚动列使用相同的实色，避免叠加画布渐变或露出横向滚动的文字。 */
    --table-face: var(--zj-surface);
    --table-heading: color-mix(in srgb, var(--zj-ink) 5%, var(--table-face));
    overflow: auto;
    --zj-panel-padding: 0;
    /* 五人共用一半表宽，更多角色沿用可读列宽并在表内横向滚动。 */
    --role-width: clamp(81px, calc(10cqi - 4px), 126px);
    --project-width: clamp(224px, 25cqi, 300px);
    scroll-padding-inline-start: var(--project-width);
}
table {
    inline-size: 100%;
    border-spacing: 0;
    text-align: center;
    font-variant-numeric: tabular-nums;
}
th,
td {
    padding: 8px 3px;
    font-weight: 400;
    overflow-wrap: anywhere;
    background-color: var(--table-face);
}
thead th {
    background-color: var(--table-heading);
}
thead {
    font-size: var(--zj-text-body);
    color: color-mix(in srgb, var(--zj-muted) 65%, var(--zj-ink));
}
thead .project-column {
    text-align: start;
    padding-inline-start: 18px;
}
tbody :is(th, td) {
    border-block-start: 1px solid var(--zj-border);
}
.project-column {
    position: sticky;
    inset-inline-start: 0;
    z-index: 2;
    inline-size: var(--project-width);
    min-inline-size: var(--project-width);
    max-inline-size: var(--project-width);
    border-inline-end: 1px solid var(--zj-border);
}
.character-column {
    min-inline-size: var(--role-width);
}
thead th:nth-last-child(3) {
    inline-size: clamp(55px, 7cqi, 100px);
}
thead th:nth-last-child(2) {
    inline-size: clamp(86px, 10cqi, 138px);
    min-inline-size: 86px;
}
thead th:last-child {
    inline-size: clamp(65px, 8cqi, 104px);
}
.member,
.cell,
.subject {
    inline-size: 100%;
    box-shadow: none;
}
.member,
.balance,
.money {
    font-size: var(--zj-text-body);
}
.member {
    padding-inline: 0;
    gap: 4px;
}
.member img {
    inline-size: 20px;
    block-size: 20px;
    object-fit: contain;
}
.member span {
    white-space: nowrap;
    text-overflow: ellipsis;
    overflow: hidden;
    max-inline-size: calc(var(--role-width) - 30px);
}
.subject {
    justify-content: start;
    text-align: start;
    padding-inline: 8px;
    gap: 8px;
    color: var(--zj-ink);
}
.subject > span:last-child {
    display: grid;
    text-align: start;
    gap: 3px;
    min-inline-size: 0;
    overflow-wrap: anywhere;
}
.goal-name {
    font-size: var(--zj-text-section);
    word-break: keep-all;
}
.met {
    color: var(--zj-status-success-ink);
}
.money {
    color: color-mix(in srgb, var(--zj-status-warning-ink) 80%, var(--zj-ink));
    padding-inline: 0;
    gap: 0;
}
small {
    font-size: var(--zj-text-control);
    color: var(--zj-muted);
}
.cell,
.balance {
    display: grid;
    justify-content: stretch;
    justify-items: center;
    gap: 7px;
    padding: 6px 2px;
}
.balance {
    margin-inline: auto;
    inline-size: min(100%, 300px);
}
.balance :deep(.ticks) {
    inline-size: 100%;
}
.cell-value {
    display: flex;
    align-items: center;
    gap: 3px;
    font-size: var(--zj-text-section);
}
.unknown {
    color: var(--zj-status-warning-ink);
}
.cell-value .zj-icon {
    inline-size: 14px;
    block-size: 14px;
}
.cell :deep(.ticks) {
    inline-size: 100%;
    max-inline-size: 112px;
    gap: 2px;
}
.ring-action {
    padding: 0;
}
.ring-total {
    inline-size: 49px;
    margin-inline: auto;
}
.ring-total :deep(.readout) {
    font-size: var(--zj-text-control);
}
.focused {
    background-color: color-mix(in srgb, var(--zj-control-on) 11%, var(--table-face));
}
@container goals (min-width: 1050px) {
    th,
    td {
        padding-block: 10px;
    }
    .member img {
        inline-size: 24px;
        block-size: 24px;
    }
    .cell :deep(.ticks) {
        gap: 3px;
    }
}
@container goals (max-width: 940px) {
    .subject {
        padding-inline: 6px 3px;
        gap: 6px;
    }
    .subject :deep(.symbol) {
        inline-size: 32px;
        block-size: 32px;
    }
    .goal-name {
        font-size: var(--zj-text-body);
    }
    .money {
        font-size: var(--zj-text-control);
    }
    thead {
        font-size: var(--zj-text-control);
    }
}
</style>
