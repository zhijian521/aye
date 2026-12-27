<script setup lang="ts">
import { useFantasyUpdates } from '../sync'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId } from 'vue'

import type { CharacterProfile, CharacterStore } from '../../../contracts/characters'
import type { GoalDraft, GoalGrowthUpdate, GoalRecord, GoalStore } from '../../../contracts/goals'
import { activeLocale, t } from '../../../localization'
import {
    Button,
    ConfirmDialog,
    createMessageQueue,
    DateTimeField,
    Dialog,
    IconButton,
    MessageHost,
    PageHeading,
    EmptyState,
    InlineNotice,
    SegmentedControl,
    SelectField,
    SurfacePanel,
    TextField,
    vTooltip,
} from '../../../ui'
import {
    ArrowUpRightIcon,
    BlocksIcon,
    HistoryIcon,
    InfoIcon,
    ListIcon,
    PencilIcon,
    PlusIcon,
    RefreshIcon,
    SearchIcon,
    TargetIcon,
} from '../../../ui/icons'
import { schoolEmblems } from '../game-asset-catalog'
import CharacterHistory from '../characters/CharacterHistory.vue'
import { profileLabel } from '../characters/roster'
import { today } from '../earnings/earnings-ledger'
import FantasyFilters from '../FantasyFilters.vue'
import FantasySummary from '../FantasySummary.vue'
import GoalMatrix from './GoalMatrix.vue'
import GoalResources from './GoalResources.vue'
import { estimate, estimateForMember } from './goal-resources'
import GoalCard from './GoalCard.vue'
import GoalEditor from './GoalEditor.vue'
import GoalGrowth from './GoalGrowth.vue'
import GoalHistory from './GoalHistory.vue'
import GoalFormDialog from './GoalFormDialog.vue'
import GoalTools from './GoalTools.vue'
import GoalsHistory from './GoalsHistory.vue'
import { goalModes } from './goal-options'
import { formatHundredths, goalProgress, parseHundredths } from './progress'

const props = defineProps<{ initialId?: string; title: string; store?: GoalStore; characterStore?: CharacterStore }>()
const page = ref<HTMLElement>()
const records = shallowRef<GoalRecord[]>([])
const characters = shallowRef<CharacterProfile[]>([])
const loading = ref(false)
const working = ref(false)
const loadError = ref('')
const error = ref('')
const messages = createMessageQueue()
const creating = ref(false)
const editing = shallowRef<GoalDraft>()
const member = ref('')
const fieldToFill = ref('')
const resourceOpen = ref(false)
const showEstimateHint = ref(false)
const resourceId = ref('')
const breakdownMode = ref('member')
const matrixMinWidth = 730
const defaultView = ref<'matrix' | 'cards'>('cards')
const chosenView = ref<typeof defaultView.value>()
const view = computed({
    get: () => chosenView.value ?? defaultView.value,
    set: (value: string) => {
        if (value === 'matrix' || value === 'cards') chosenView.value = value
    },
})
let viewObserver: ResizeObserver | undefined
const focused = ref('')
const adjustmentOpen = ref(false)
const adjustmentId = useId()
const historyOpen = ref(false)
const historyMember = ref('')
const allHistoryOpen = ref(false)
const growthOpen = ref(false)
const removing = ref(false)
const removingAdjustmentId = ref('')
const selected = ref('')
const current = computed(() => records.value.find((record) => record.draft.id === selected.value))
const adjustment = ref({ id: '', delta: '', note: '', occurredOn: '' })
let initialAdjustmentDate = ''
const adjustmentDirty = computed(
    () =>
        !!(
            adjustment.value.delta.trim() ||
            adjustment.value.note.trim() ||
            adjustment.value.occurredOn !== initialAdjustmentDate
        ),
)
const projected = computed(() => {
    const delta = parseHundredths(adjustment.value.delta)
    const record = current.value
    if (!record || record.draft.kind !== 'manual' || delta === null) return ''
    return t('fantasy.goals.projected', {
        amount: formatHundredths(record.progressHundredths + delta),
        unit: record.draft.unit,
    })
})
const status = ref('all')
const category = ref('all')
const search = ref('')
const views = computed(() => [
    { value: 'matrix', label: t('fantasy.goals.matrixView'), icon: ListIcon },
    { value: 'cards', label: t('fantasy.goals.cardView'), icon: BlocksIcon },
])
const categories = computed(() => [{ value: 'all', label: t('fantasy.goals.types') }, ...goalModes()])
const emblems = computed(
    () => new Map(characters.value.map(({ draft }) => [draft.id, schoolEmblems.get(draft.school)])),
)
const labels = computed(() => new Map(characters.value.map(({ draft }) => [draft.id, draft.name])))
const searchableMembers = computed(() => {
    const roster = characters.value.map((p) => p.draft)
    return new Map(roster.map((draft) => [draft.id, profileLabel(draft, roster)]))
})
const entries = computed(() => records.value.map((record) => goalProgress(record, characters.value)))
const estimates = computed(() => new Map(entries.value.map((entry) => [entry.record.draft.id, estimate([entry])])))
const total = computed(() => estimate(entries.value))
const resourceEntries = computed(() =>
    entries.value.filter((entry) => !resourceId.value || resourceId.value === entry.record.draft.id),
)
const resourceEstimate = computed(() =>
    resourceId.value ? (estimates.value.get(resourceId.value) ?? total.value) : total.value,
)
const breakdown = computed(() => {
    if (breakdownMode.value === 'member')
        return characters.value.map(({ draft }) => ({
            id: draft.id,
            label: labels.value.get(draft.id) ?? draft.name,
            cost: estimateForMember(resourceEntries.value, draft.id),
        }))
    const assigned = new Map<string, number>()
    return resourceEntries.value.map((entry) => ({
        id: entry.record.draft.id,
        label: entry.record.draft.name,
        cost: estimate([entry], assigned),
    }))
})
const costRows = computed(() =>
    breakdown.value.filter(({ cost }) => cost.missing || cost.unsupported || Object.values(cost.totals).some(Boolean)),
)
const estimateHint = computed(() =>
    breakdownMode.value === 'goal'
        ? t('fantasy.goals.estimateHint') + ' ' + t('fantasy.goals.estimateOrder')
        : t('fantasy.goals.estimateHint'),
)
const activeGoal = computed(() => entries.value.find((entry) => entry.record.draft.id === selected.value))
const historyRoles = computed(() => {
    const roster = new Map(characters.value.map(({ draft }) => [draft.id, draft]))
    return current.value?.draft.memberIds.flatMap((id) => roster.get(id) ?? []) ?? []
})
const matching = computed(() => {
    const query = search.value.trim().toLowerCase()
    return entries.value.filter((entry) => {
        if (focused.value && !entry.record.draft.memberIds.includes(focused.value)) return false
        if (category.value !== 'all' && category.value !== entry.category) return false
        const { draft } = entry.record
        if (!query) return true
        const fields =
            draft.kind === 'combo'
                ? draft.items.map((item) => item.metric?.name)
                : draft.kind === 'character'
                  ? [draft.metric?.name]
                  : []
        return [draft.name, ...fields, ...draft.memberIds.map((id) => searchableMembers.value.get(id))].some((name) =>
            name?.toLowerCase().includes(query),
        )
    })
})

const statuses = computed(() => {
    const all = matching.value.length
    const met = matching.value.filter((entry) => entry.completed).length
    const counts = { all, active: all - met, met }
    return (['all', 'active', 'met'] as const).map((value) => ({
        value,
        label: `${t(`fantasy.goals.${value}`)}  ${counts[value]}`,
    }))
})
const visible = computed(() =>
    matching.value.filter((entry) => status.value === 'all' || entry.completed === (status.value === 'met')),
)

function resetFilters() {
    category.value = status.value = 'all'
    search.value = focused.value = ''
}

const toolbar = ref<InstanceType<typeof FantasyFilters>>()
function showAll() {
    resetFilters()
    toolbar.value?.focus()
}

async function refresh() {
    if (!props.store || !props.characterStore || loading.value || working.value) return
    loading.value = true
    loadError.value = ''
    try {
        const [saved, profiles] = await Promise.all([props.store.list(), props.characterStore.list()])
        records.value = saved
        characters.value = profiles
        if (focused.value && !labels.value.has(focused.value)) focused.value = ''
    } catch {
        loadError.value = t('fantasy.goals.readError')
    } finally {
        loading.value = false
    }
}

function openResources(entry?: (typeof entries.value)[number]) {
    resourceId.value = entry?.record.draft.id ?? ''
    showEstimateHint.value = false
    breakdownMode.value = 'member'
    resourceOpen.value = true
}

function fillMissing() {
    const row = total.value.missingFields[0]
    if (row) openDetail(row.entry, row.memberId, row.fieldKey)
}

function toggleFocus(id: string) {
    focused.value = focused.value === id ? '' : id
}

function openDetail(entry: (typeof entries.value)[number], id = '', field = '') {
    if (entry.record.draft.kind === 'manual') {
        openAdjustment(entry.record.draft.id)
        return
    }
    selected.value = entry.record.draft.id
    member.value = id
    fieldToFill.value = field
    error.value = ''
    growthOpen.value = true
}

function openHistory(entry: (typeof entries.value)[number], id = focused.value) {
    selected.value = entry.record.draft.id
    historyMember.value = historyRoles.value.find((role) => role.id === id)?.id ?? historyRoles.value[0]?.id ?? ''
    historyOpen.value = true
}

function openEditor(draft?: GoalDraft) {
    error.value = ''
    editing.value = draft
    creating.value = true
}

function openAdjustment(id: string) {
    selected.value = id
    error.value = ''
    initialAdjustmentDate = today()
    adjustment.value = { id: crypto.randomUUID(), delta: '', note: '', occurredOn: initialAdjustmentDate }
    adjustmentOpen.value = true
}

function leaveAdjustment(action: () => void) {
    adjustment.value = { ...adjustment.value, delta: '', note: '', occurredOn: initialAdjustmentDate }
    action()
}

function openRemoval(id: string, adjustmentId = '') {
    error.value = ''
    selected.value = id
    removingAdjustmentId.value = adjustmentId
    removing.value = true
}

function replace(record: GoalRecord) {
    records.value = records.value.map((value) => (value.draft.id === record.draft.id ? record : value))
}

async function write(action: (store: GoalStore) => Promise<void>) {
    if (!props.store || working.value || loading.value || loadError.value) return
    error.value = ''
    working.value = true
    try {
        await action(props.store)
    } catch (cause) {
        error.value = t(
            cause === 'limit-reached'
                ? 'fantasy.goals.limit'
                : cause === 'invalid-input'
                  ? 'fantasy.goals.invalid'
                  : cause === 'revision-conflict'
                    ? growthOpen.value
                        ? 'fantasy.goals.growthConflict'
                        : 'fantasy.goals.conflict'
                    : 'fantasy.goals.retry',
        )
    } finally {
        working.value = false
        await nextTick()
        if (document.activeElement === document.body) {
            const selector = historyOpen.value ? '.history-dialog .zj-dialog-close' : '.new-goal'
            page.value?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true })
        }
    }
}

function create(draft: GoalDraft) {
    void write(async (store) => {
        const previous = editing.value
        const saved = previous ? await store.edit(draft, previous) : await store.create(draft)
        if (previous) replace(saved)
        else records.value = [saved, ...records.value.filter((row) => row.draft.id !== saved.draft.id)]
        creating.value = false
        if (previous) {
            growthOpen.value = false
            adjustmentOpen.value = false
        }
        if (!visible.value.some((entry) => entry.record.draft.id === saved.draft.id)) resetFilters()
        messages.success(t(previous ? 'fantasy.goals.edited' : 'fantasy.goals.created'))
    })
}

function updateGrowth(updates: GoalGrowthUpdate[]) {
    void write(async (store) => {
        const saved = await store.updateProgress(selected.value, updates)
        const profiles = new Map(saved.map((p) => [p.draft.id, p]))
        growthOpen.value = false
        characters.value = characters.value.map((p) => profiles.get(p.draft.id) ?? p)
        messages.success(t('fantasy.goals.updated', { count: saved.length }))
    })
}

function recordAdjustment() {
    const { delta, id, note, occurredOn } = adjustment.value
    const deltaHundredths = parseHundredths(delta)
    if (deltaHundredths === null || !occurredOn) {
        error.value = t('fantasy.goals.badDelta')
        return
    }
    void write(async (store) => {
        replace(await store.adjust(selected.value, { id, deltaHundredths, note: note.trim(), occurredOn }))
        adjustmentOpen.value = false
        messages.success(t('fantasy.goals.recorded'))
    })
}

function remove() {
    void write(async (store) => {
        const id = selected.value
        if (removingAdjustmentId.value) replace(await store.removeAdjustment(id, removingAdjustmentId.value))
        else {
            await store.remove(id)
            records.value = records.value.filter(({ draft }) => draft.id !== id)
            growthOpen.value = false
            adjustmentOpen.value = false
        }
        removing.value = false
        messages.success(t('fantasy.goals.deleted'))
    })
}

function updateDefaultView(width: number) {
    if (width > 0) defaultView.value = width > matrixMinWidth ? 'matrix' : 'cards'
}

onMounted(() => {
    const container = page.value
    if (container) {
        updateDefaultView(container.clientWidth)
        viewObserver = new ResizeObserver(([entry]) => {
            if (entry && !chosenView.value) updateDefaultView(entry.contentRect.width)
        })
        viewObserver.observe(container)
    }
    void refresh().then(() => {
        const entry = props.initialId && entries.value.find((item) => item.record.draft.id === props.initialId)
        if (entry && page.value) openDetail(entry)
    })
})
onBeforeUnmount(() => viewObserver?.disconnect())
useFantasyUpdates(['goal', 'adjustment', 'profile'], refresh)
</script>

<template>
    <div ref="page" class="goals-page">
        <MessageHost :queue="messages" />
        <PageHeading :title="title">
            <template v-if="store && characterStore" #actions>
                <IconButton
                    v-tooltip="t('fantasy.goals.refresh')"
                    :label="t('fantasy.goals.refresh')"
                    :icon="RefreshIcon"
                    variant="secondary"
                    :loading="loading"
                    @click="refresh"
                />
                <IconButton
                    v-tooltip="t('fantasy.goals.allHistory')"
                    :label="t('fantasy.goals.allHistory')"
                    :icon="HistoryIcon"
                    variant="secondary"
                    :disabled="loading || !!loadError"
                    aria-haspopup="dialog"
                    @click="allHistoryOpen = true"
                />
                <Button
                    class="new-goal"
                    variant="primary"
                    :disabled="loading || !!loadError"
                    aria-haspopup="dialog"
                    @click="openEditor()"
                >
                    <template #icon><PlusIcon class="zj-icon" /></template>{{ t('fantasy.goals.create') }}
                </Button>
            </template>
        </PageHeading>
        <SurfacePanel v-if="!store || !characterStore" class="fantasy-panel">
            <EmptyState class="fantasy-empty" :title="t('fantasy.goals.desktop')" :icon="TargetIcon" />
        </SurfacePanel>
        <template v-else>
            <FantasySummary v-if="!loadError" class="goals-summary" :title="t('fantasy.goals.resources')">
                <template #actions>
                    <Button size="sm" variant="ghost" aria-haspopup="dialog" @click="openResources()"
                        >{{ t('fantasy.goals.resourceDetails') }}<ArrowUpRightIcon class="zj-icon"
                    /></Button>
                    <Button
                        v-if="total.missing"
                        size="sm"
                        variant="ghost"
                        class="fill-missing"
                        :disabled="loading || working"
                        aria-haspopup="dialog"
                        :aria-label="
                            t('fantasy.goals.fillMissing') +
                            ' · ' +
                            t('fantasy.goals.missingCount', { count: total.missing })
                        "
                        :title="t('fantasy.goals.fillMissing')"
                        @click="fillMissing"
                        >{{ t('fantasy.goals.missingCount', { count: total.missing }) }}<PencilIcon class="zj-icon"
                    /></Button>
                    <small v-if="total.unsupported">{{
                        t('fantasy.goals.outside', { count: total.unsupported })
                    }}</small>
                </template>
                <GoalResources
                    class="summary-resources summary-stats"
                    :estimate="total"
                    compact
                    @details="openResources()"
                />
            </FantasySummary>
            <FantasyFilters ref="toolbar" v-model="search" :label="t('fantasy.goals.search')">
                <template #leading>
                    <SegmentedControl
                        v-model="status"
                        class="status-filter"
                        :label="t('fantasy.goals.status')"
                        :options="statuses"
                    />
                    <Button v-if="focused" size="sm" @click="focused = ''">{{ labels.get(focused) }} ×</Button>
                </template>
                <SelectField v-model="category" :label="t('fantasy.goals.type')" :options="categories" truncate />
                <SegmentedControl
                    v-model="view"
                    presentation="icon"
                    :label="t('fantasy.goals.view')"
                    :options="views"
                />
            </FantasyFilters>
            <InlineNotice v-if="loadError" tone="danger" role="alert">
                {{ loadError }}
                <template #actions
                    ><Button size="sm" @click="refresh">{{ t('common.retry') }}</Button></template
                >
            </InlineNotice>
            <SurfacePanel v-if="!loading && !loadError && !visible.length" class="fantasy-panel" role="status">
                <EmptyState
                    class="fantasy-empty"
                    :icon="records.length ? SearchIcon : TargetIcon"
                    :title="t(records.length ? 'fantasy.goals.noMatch' : 'fantasy.goals.empty')"
                >
                    <template v-if="records.length" #actions>
                        <Button size="sm" @click="showAll">{{ t('fantasy.filters.clear') }}</Button>
                    </template>
                </EmptyState>
            </SurfacePanel>
            <div :aria-busy="loading">
                <GoalMatrix
                    v-if="visible.length && view === 'matrix'"
                    :entries="visible"
                    :characters="characters"
                    :labels="labels"
                    :costs="estimates"
                    :focused="focused"
                    :disabled="loading || !!loadError"
                    @focus="toggleFocus"
                    @detail="openDetail"
                    @history="openHistory"
                    @resources="openResources"
                />
                <div v-else-if="view === 'cards'" class="goal-list">
                    <GoalCard
                        v-for="entry in visible"
                        :key="entry.record.draft.id"
                        :entry="entry"
                        :labels="labels"
                        :emblems="emblems"
                        :costs="estimates.get(entry.record.draft.id)"
                        :disabled="loading || !!loadError"
                        @update="(id, field) => openDetail(entry, id, field)"
                        @history="openHistory(entry)"
                        @resources="openResources(entry)"
                    />
                </div>
            </div>
            <Dialog
                v-if="resourceOpen"
                v-model:open="resourceOpen"
                class="resource-dialog"
                size="lg"
                :title="t('fantasy.goals.resourceDetails')"
                :description="resourceId ? resourceEntries[0]?.record.draft.name : undefined"
                :close-label="t('common.closeDialog')"
            >
                <div class="resource-details">
                    <GoalResources
                        v-if="Object.values(resourceEstimate.totals).some(Boolean)"
                        :estimate="resourceEstimate"
                    />
                    <div v-if="costRows.length" class="breakdown-head">
                        <SegmentedControl
                            v-model="breakdownMode"
                            :label="t('fantasy.goals.resourceDetails')"
                            :options="[
                                { value: 'member', label: t('fantasy.goals.byMember') },
                                { value: 'goal', label: t('fantasy.goals.byGoal') },
                            ]"
                        />
                        <IconButton
                            v-tooltip="t('fantasy.goals.estimateRules')"
                            :icon="InfoIcon"
                            size="sm"
                            :label="t('fantasy.goals.estimateRules')"
                            :aria-expanded="showEstimateHint"
                            @click="showEstimateHint = !showEstimateHint"
                        />
                        <small v-if="showEstimateHint">{{ estimateHint }}</small>
                    </div>
                    <div v-if="costRows.length" class="breakdown-list">
                        <SurfacePanel v-for="row in costRows" :key="row.id" class="breakdown" variant="quiet">
                            <div class="breakdown-head">
                                <img
                                    v-if="breakdownMode === 'member' && emblems.get(row.id)"
                                    :src="emblems.get(row.id)"
                                    alt=""
                                />
                                <h3>{{ row.label }}</h3>
                                <small v-if="row.cost.missing">{{
                                    t('fantasy.goals.missingCount', { count: row.cost.missing })
                                }}</small>
                                <small v-if="row.cost.unsupported">{{
                                    t('fantasy.goals.outside', { count: row.cost.unsupported })
                                }}</small>
                            </div>
                            <GoalResources v-if="Object.values(row.cost.totals).some(Boolean)" :estimate="row.cost" />
                        </SurfacePanel>
                    </div>
                    <small v-else>{{ t('fantasy.goals.noEstimate') }}</small>
                </div>
            </Dialog>
            <GoalEditor
                v-if="creating"
                v-model:open="creating"
                :draft="editing"
                :characters="characters"
                :labels="labels"
                :error="error"
                :working="working"
                @save="create"
            />
            <GoalFormDialog
                v-if="adjustmentOpen"
                v-model:open="adjustmentOpen"
                :title="t('fantasy.goals.record')"
                :description="current?.draft.name"
                :working="working"
                :dirty="adjustmentDirty"
                :form-id="adjustmentId"
                :save-label="t('fantasy.goals.saveDelta')"
                :error="error"
                removable
                @remove="leaveAdjustment(() => openRemoval(selected))"
            >
                <template #default="{ request }">
                    <form :id="adjustmentId" class="log-form" @submit.prevent="recordAdjustment">
                        <GoalTools
                            v-if="activeGoal"
                            :working="working"
                            manual
                            @edit="request(() => leaveAdjustment(() => openEditor(current?.draft)))"
                            @history="openHistory(activeGoal)"
                        />
                        <SurfacePanel v-if="current?.draft.kind === 'manual'" variant="quiet" class="log-balance">
                            {{
                                t('fantasy.goals.balance', {
                                    kind: t('fantasy.goals.recordedProgress'),
                                    current: formatHundredths(current.progressHundredths),
                                    target: formatHundredths(current.draft.targetHundredths),
                                    unit: current.draft.unit,
                                })
                            }}
                            <span>{{ projected }}</span>
                        </SurfacePanel>
                        <TextField
                            v-model="adjustment.delta"
                            :label="t('fantasy.goals.delta')"
                            inputmode="decimal"
                            maxlength="14"
                            :disabled="working"
                            required
                            autofocus
                        />
                        <DateTimeField
                            v-model="adjustment.occurredOn"
                            :label="t('fantasy.goals.day')"
                            :picker-locale="activeLocale"
                            :disabled="working"
                            required
                        />
                        <TextField
                            v-model="adjustment.note"
                            :label="t('fantasy.goals.note')"
                            maxlength="250"
                            :disabled="working"
                        />
                    </form>
                </template>
            </GoalFormDialog>
            <GoalGrowth
                v-if="growthOpen && activeGoal"
                v-model:open="growthOpen"
                :entry="activeGoal"
                :entries="entries"
                :characters="characters"
                :labels="labels"
                :initial-member="member"
                :initial-field="fieldToFill"
                :working="working"
                :error="error"
                @save="updateGrowth"
                @edit="openEditor(activeGoal.record.draft)"
                @history="openHistory(activeGoal, $event)"
                @resources="openResources(activeGoal)"
                @remove="openRemoval(selected)"
            />
            <GoalsHistory
                v-if="allHistoryOpen"
                v-model:open="allHistoryOpen"
                :records="records"
                :characters="characters"
                :character-store="characterStore"
            />
            <Dialog
                v-if="current?.draft.kind === 'manual'"
                v-model:open="historyOpen"
                class="history-dialog"
                :title="t('fantasy.goals.history')"
                :description="current?.draft.name"
                :close-label="t('common.closeDialog')"
            >
                <GoalHistory v-if="historyOpen && current" :record="current" @remove="openRemoval(selected, $event)" />
            </Dialog>
            <Dialog
                v-else
                v-model:open="historyOpen"
                class="history-dialog"
                :title="t('fantasy.roster.history')"
                :close-label="t('common.closeDialog')"
                size="lg"
            >
                <CharacterHistory
                    v-if="historyOpen && historyRoles.length"
                    :initial="historyMember"
                    :roles="historyRoles"
                    :store="characterStore"
                    name-only
                />
            </Dialog>
            <ConfirmDialog
                v-model:open="removing"
                :title="t(removingAdjustmentId ? 'fantasy.goals.deleteLog' : 'fantasy.goals.remove')"
                :description="
                    t(removingAdjustmentId ? 'fantasy.goals.removeHint' : 'fantasy.goals.deleteHint', {
                        name: current?.draft.name ?? '',
                    })
                "
                :confirm-label="t('fantasy.goals.confirm')"
                :cancel-label="t('common.cancel')"
                :error="error"
                :busy="working"
                @confirm="remove"
            />
        </template>
    </div>
</template>

<style scoped>
.goals-page,
.goal-list,
.log-form {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
}
.goal-list,
.log-form {
    gap: 14px;
}
.goals-page {
    gap: var(--zj-page-gap);
    container: goals / inline-size;
}
.goal-list {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, clamp(270px, 24cqi, 320px)), 1fr));
    align-items: start;
    gap: 12px;
}
.goals-summary {
    --summary-art: url('./river-day.webp');
}
:root[lang='en-US'] .goals-summary {
    --summary-width: clamp(680px, 72cqi, 900px);
}
:root[data-aye-mode='dark'] .goals-summary {
    --summary-art: url('./river-night.webp');
}
.fill-missing {
    color: var(--zj-status-warning-ink);
    background: var(--zj-status-warning-surface);
}
.goals-summary small,
.resource-details small {
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
}
.goals-page :deep(.confirm-dialog.is-sm) {
    --_dialog-width: 28rem;
}
.resource-dialog.is-lg,
.history-dialog.is-lg {
    --_dialog-width: 65rem;
}
.history-dialog.is-md {
    --_dialog-width: 47rem;
}
.resource-details,
.breakdown-list {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
}
.breakdown-list {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 425px), 1fr));
    align-items: start;
}
.breakdown-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
}
.breakdown-head img {
    inline-size: 22px;
    block-size: 22px;
}
.breakdown {
    --zj-panel-padding: 12px;
}
.breakdown h3 {
    margin: 0 auto 0 0;
    font-size: var(--zj-text-body);
    font-weight: 400;
    overflow-wrap: anywhere;
}
.breakdown small {
    color: var(--zj-status-warning-ink);
}
.breakdown :deep(.resources) {
    margin-block-start: 8px;
}
.log-form {
    grid-template-columns: repeat(2, minmax(0, 1fr));
}
.log-form > :is(.log-balance, .goal-tools, :last-child) {
    grid-column: 1 / -1;
}
.log-balance {
    --zj-panel-padding: 12px;
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 6px;
    font-size: var(--zj-text-body);
    overflow-wrap: anywhere;
}
.log-balance span {
    color: var(--zj-status-success-ink);
}
[role='alert'] {
    color: var(--zj-status-danger-ink);
    font-size: var(--zj-text-control, 13px);
}
@container goals (max-width: 680px) {
    .status-filter {
        flex-basis: 100%;
    }
    .status-filter :deep(.segment-option) {
        flex: 1;
    }
}
</style>
