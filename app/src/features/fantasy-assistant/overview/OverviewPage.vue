<script setup lang="ts">
import { useFantasyUpdates } from '../sync'
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
import type { CharacterProfile, CharacterStore } from '../../../contracts/characters'
import type { AccountEntry, AccountSources, EconomyStore } from '../../../contracts/economy'
import type { GoalRecord, GoalStore } from '../../../contracts/goals'
import type { EarningsStore } from '../../../contracts/earnings'
import { t } from '../../../localization'
import {
    Button,
    EmptyState,
    IconButton,
    PageHeading,
    ProgressIndicator,
    SegmentedControl,
    SurfacePanel,
    vTooltip,
} from '../../../ui'
import { ChevronRightIcon, NotebookIcon, TargetIcon, UserIcon } from '../../../ui/icons'
import { clockLabel } from '../earnings/ledger-report'
import { today } from '../earnings/earnings-ledger'
import { schoolEmblems } from '../game-asset-catalog'
import { goalProgress } from '../goals/progress'
import OverviewSummary from './OverviewSummary.vue'
import OverviewTrend from './OverviewTrend.vue'
import RecentTransactions from './RecentTransactions.vue'
import { overviewRange, overviewLedger, overviewAccounts, trainingTotals, type Period } from './overview'

const props = defineProps<{
    store?: EarningsStore
    economy?: EconomyStore
    goals?: GoalStore
    characters?: CharacterStore
}>()
const emit = defineEmits<{ visit: [page: string, id?: string]; openAccounts: []; openGoals: []; openCharacters: [] }>()
const period = ref<Period>('week')
const requested = ref<Period>('week')
const periods = computed(() => [
    { value: 'week', label: t('fantasy.panorama.week') },
    { value: 'month', label: t('fantasy.panorama.month') },
    { value: 'all', label: t('fantasy.accounts.allTime') },
])
const day = ref(today())
const range = computed(() => overviewRange(period.value, day.value))
const data = shallowRef<{
    from: string
    now: number
    sources?: AccountSources
    accounts?: AccountEntry[]
}>()
const ledger = computed(() => data.value?.sources && overviewLedger(data.value.sources, range.value, data.value.now))
const accounts = computed(() => data.value?.accounts && overviewAccounts(data.value.accounts, range.value))
const profiles = shallowRef<CharacterProfile[]>()
const records = shallowRef<GoalRecord[]>()
const rosterError = ref(false)
const growthError = ref(false)
const roster = computed(() => profiles.value?.map((p) => p.draft) ?? [])
const members = computed(() =>
    roster.value
        .map((member) => {
            const online = ledger.value?.online.has(member.id)
            const seconds = ledger.value?.durations.get(member.id) ?? 0
            const duration = ledger.value ? clockLabel(seconds) : '—'
            const info = [member.school, member.level == null ? '' : t('fantasy.desk.level', { n: member.level })]
                .filter(Boolean)
                .join(' · ')
            const { training, petTraining } = trainingTotals(member.metrics)
            const description = [
                member.server,
                info,
                training === null ? '' : t('fantasy.panorama.training') + ' ' + training,
                petTraining === null ? '' : t('fantasy.panorama.petTraining') + ' ' + petTraining,
                online ? t('fantasy.desk.online') : '',
                t('fantasy.ledger.duration') + ' ' + duration,
            ]
                .filter(Boolean)
                .join(' · ')
            return { member, info, training, petTraining, online, seconds, duration, description }
        })
        .sort((a, b) => Number(!!b.online) - Number(!!a.online) || b.seconds - a.seconds),
)
const hasTraining = computed(() => members.value.some((row) => row.training !== null || row.petTraining !== null))
const targets = computed(() => {
    const members = profiles.value
    if (!members || !records.value) return
    const { from, to } = range.value
    const within = (date?: string) => !!date && date >= from && date <= to
    const updated = new Set(
        members.filter((p) => p.savedAt && within(today(0, Date.parse(p.savedAt)))).map((p) => p.draft.id),
    )
    return records.value
        .map((record) => {
            const { draft } = record
            const { percent, completed } = goalProgress(record, members)
            const active =
                draft.kind === 'manual'
                    ? record.adjustments.some((a) => within(a.occurredOn))
                    : draft.memberIds.some((id) => updated.has(id))
            return { id: draft.id, name: draft.name, percent, completed, active }
        })
        .sort((a, b) => Number(b.active) - Number(a.active) || Number(a.completed) - Number(b.completed))
})

let sequence = 0
async function refreshLedger() {
    if (!props.economy) return
    const request = ++sequence
    const to = today()
    // 周、月共用一次读取。只有选择全部时才读取更早的历史。
    const week = overviewRange('week', to).from
    const month = overviewRange('month', to).from
    const all = requested.value === 'all'
    const from = all ? overviewRange('all', to).from : week < month ? week : month
    const [sources, accounts] = await Promise.allSettled([
        props.economy.listSources(from, to),
        props.economy.listAccount(to.slice(0, 7), all ? 'all' : week < month ? 'threeMonths' : 'month'),
    ])
    if (request !== sequence || all !== (requested.value === 'all')) return
    day.value = to
    period.value = requested.value
    data.value = {
        from,
        now: Date.now(),
        sources: sources.status === 'fulfilled' && Array.isArray(sources.value?.entries) ? sources.value : undefined,
        accounts: accounts.status === 'fulfilled' ? accounts.value : undefined,
    }
}
// 读取更早的流水时保留原面板，数据与周期一次切换。
watch(requested, (next) => {
    if (!data.value || day.value !== today() || data.value.from > overviewRange(next, day.value).from)
        void refreshLedger()
    else period.value = next
})

let growthSequence = 0
async function refreshGrowth() {
    if (!props.characters) return
    const request = ++growthSequence
    const [characters, goals] = await Promise.allSettled([props.characters.list(), props.goals?.list()])
    if (request !== growthSequence) return
    rosterError.value = characters.status === 'rejected'
    growthError.value = rosterError.value || goals.status === 'rejected'
    profiles.value = characters.status === 'fulfilled' ? characters.value : undefined
    records.value = goals.status === 'fulfilled' ? goals.value : undefined
}
function reload() {
    if (document.hidden || !props.store) return
    void refreshGrowth()
    void refreshLedger()
}
const timer = window.setInterval(reload, 30000)
document.addEventListener('visibilitychange', reload)
onUnmounted(() => {
    sequence++
    growthSequence++
    window.clearInterval(timer)
    document.removeEventListener('visibilitychange', reload)
})
reload()
useFantasyUpdates([], reload)
</script>

<template>
    <div class="overview-page">
        <PageHeading :title="t('nav.overview')">
            <template v-if="store" #actions>
                <SegmentedControl
                    v-model="requested"
                    :label="t('fantasy.panorama.period')"
                    :options="periods"
                    :aria-busy="period !== requested"
                />
            </template>
        </PageHeading>
        <SurfacePanel v-if="!store" class="fantasy-panel">
            <EmptyState :title="t('fantasy.desk.desktop')" :description="t('fantasy.desk.desktopHint')" />
        </SurfacePanel>
        <template v-else>
            <OverviewSummary :ledger="ledger" :accounts="accounts" />
            <div class="dashboard">
                <SurfacePanel as="section" class="fantasy-panel trend-panel" :aria-label="t('fantasy.desk.trend')">
                    <OverviewTrend v-if="ledger" :trend="ledger.trend" :period="period" />
                    <p v-else-if="data" role="alert">
                        {{ t('fantasy.desk.weekError') }}
                        <Button size="sm" @click="refreshLedger">{{ t('common.retry') }}</Button>
                    </p>
                    <p v-else role="status">{{ t('fantasy.desk.loading') }}</p>
                </SurfacePanel>
                <SurfacePanel
                    v-if="goals && characters"
                    as="section"
                    class="fantasy-panel goals"
                    :aria-label="t('fantasy.desk.progress')"
                >
                    <header>
                        <h2><TargetIcon class="zj-icon" />{{ t('nav.goals') }}</h2>
                        <IconButton
                            :icon="ChevronRightIcon"
                            size="sm"
                            :label="t('fantasy.desk.openGoals')"
                            @click="emit('openGoals')"
                        />
                    </header>
                    <p v-if="growthError" role="alert">
                        {{ t('fantasy.desk.growthError') }}
                        <Button size="sm" @click="refreshGrowth">{{ t('common.retry') }}</Button>
                    </p>
                    <div v-else-if="targets?.length" class="targets">
                        <button
                            v-for="goal in targets"
                            :key="goal.id"
                            type="button"
                            :class="{ completed: goal.completed }"
                            :style="{ '--percent': goal.percent }"
                            @click="emit('visit', 'goals', goal.id)"
                            :aria-label="goal.name"
                            :aria-description="goal.percent + '%'"
                            v-tooltip="goal.name + ' · ' + goal.percent + '%'"
                        >
                            <ProgressIndicator shape="ring" :label="goal.name" :percent="goal.percent" />
                            <span>{{ goal.name }}</span>
                        </button>
                    </div>
                    <Button v-else-if="targets" class="empty" variant="ghost" @click="emit('openGoals')"
                        >{{ t('fantasy.desk.noGoals') }} →</Button
                    >
                    <p v-else role="status">{{ t('fantasy.desk.loadingGoals') }}</p>
                </SurfacePanel>
                <SurfacePanel
                    v-if="economy"
                    as="section"
                    class="recent fantasy-panel"
                    :aria-label="t('fantasy.desk.recent')"
                >
                    <header>
                        <h2><NotebookIcon class="zj-icon" />{{ t('fantasy.desk.recent') }}</h2>
                        <IconButton
                            :icon="ChevronRightIcon"
                            size="sm"
                            :label="t('fantasy.panorama.viewAll')"
                            @click="emit('openAccounts')"
                        />
                    </header>
                    <p v-if="data && !accounts" role="alert">
                        {{ t('fantasy.desk.recentError') }}
                        <Button size="sm" @click="refreshLedger">{{ t('common.retry') }}</Button>
                    </p>
                    <RecentTransactions
                        v-else-if="accounts?.recent.length"
                        :entries="accounts.recent"
                        :roster="roster"
                        @open="emit('openAccounts')"
                    />
                    <Button v-else-if="accounts" class="empty" variant="ghost" @click="emit('openAccounts')"
                        >{{ t('fantasy.panorama.noTrades') }} →</Button
                    >
                    <p v-else role="status">{{ t('fantasy.desk.loading') }}</p>
                </SurfacePanel>
                <SurfacePanel
                    v-if="characters"
                    as="section"
                    class="fantasy-panel team"
                    :class="{ 'has-training': hasTraining }"
                    aria-labelledby="overview-team-title"
                >
                    <header>
                        <div class="team-title">
                            <h2 id="overview-team-title"><UserIcon class="zj-icon" />{{ t('fantasy.desk.team') }}</h2>
                            <small v-if="profiles">{{ t('fantasy.panorama.team', { n: roster.length }) }}</small>
                        </div>
                        <template v-if="hasTraining">
                            <small>{{ t('fantasy.panorama.training') }}</small>
                            <small>{{ t('fantasy.panorama.petTraining') }}</small>
                        </template>
                        <div class="time-heading">
                            <small v-if="members.length">{{ t('fantasy.ledger.hours') }}</small>
                            <IconButton
                                :icon="ChevronRightIcon"
                                size="sm"
                                :label="t('fantasy.desk.openRoster')"
                                @click="emit('openCharacters')"
                            />
                        </div>
                    </header>
                    <p v-if="rosterError" role="alert">{{ t('fantasy.desk.teamError') }}</p>
                    <p v-else-if="!profiles" role="status">{{ t('fantasy.desk.loadingTeam') }}</p>
                    <Button v-else-if="!members.length" class="empty" variant="ghost" @click="emit('openCharacters')"
                        >{{ t('fantasy.desk.openRoster') }} →</Button
                    >
                    <div v-else class="members">
                        <button
                            v-for="{ member, info, training, petTraining, online, duration, description } in members"
                            :key="member.id"
                            type="button"
                            class="member"
                            @click="emit('visit', 'characters', member.id)"
                            :aria-label="member.name"
                            :aria-description="description"
                            v-tooltip="member.name + ' · ' + description"
                        >
                            <span class="identity">
                                <span class="avatar" :class="{ online }" aria-hidden="true">
                                    <img
                                        v-if="schoolEmblems.has(member.school?.trim())"
                                        :src="schoolEmblems.get(member.school.trim())"
                                        alt=""
                                    />
                                    <template v-else>{{ Array.from(member.name)[0] }}</template>
                                </span>
                                <span class="member-name">{{ member.name }}</span>
                                <small v-if="info">{{ info }}</small>
                            </span>
                            <template v-if="hasTraining">
                                <span>{{ training ?? '—' }}</span>
                                <span>{{ petTraining ?? '—' }}</span>
                            </template>
                            <span class="duration" :class="{ online }">{{ duration }}</span>
                        </button>
                    </div>
                </SurfacePanel>
            </div>
        </template>
    </div>
</template>

<style scoped>
.overview-page {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--zj-page-gap);
    container: overview / inline-size;
    --gain: var(--zj-status-success-ink);
    --loss: var(--zj-status-danger-ink);
    --zj-panel-padding: 12px 16px;
    font-variant-numeric: tabular-nums;
}
.overview-page :deep(.segment-face) {
    padding-inline: 14px;
}
small,
p {
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
}
.dashboard {
    display: grid;
    grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
    gap: var(--zj-page-gap);
    --overview-plot-height: clamp(236px, 33vh, 360px);
    --overview-list-height: clamp(250px, 33vh, 340px);
}
.dashboard > section {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
    min-height: 0;
}
.dashboard > .goals,
.dashboard > .trend-panel {
    min-height: var(--overview-plot-height);
}
.dashboard > .team,
.dashboard > .recent {
    min-height: var(--overview-list-height);
}
.dashboard header,
h2 {
    display: flex;
    align-items: center;
    gap: 7px;
}
.dashboard header > .icon-button {
    margin-inline-start: auto;
}
h2 {
    margin: 0;
    font-size: var(--zj-text-section);
    font-weight: 400;
}
p,
.empty {
    margin: auto;
    overflow-wrap: anywhere;
}
.targets,
.members {
    display: grid;
    min-height: 0;
    flex: 1 1 0;
    overflow: auto;
    gap: 6px;
    align-content: start;
}
.targets {
    --ring-low: color-mix(in srgb, #81cfa0 68%, var(--gain));
    --ring-high: color-mix(in srgb, #155c42 75%, var(--gain));
    --zj-progress-fill: var(--ring-low);
    grid-template-columns: repeat(auto-fit, minmax(82px, 1fr));
    align-content: safe center;
    grid-auto-rows: 50%;
    column-gap: 4px;
    row-gap: 0;
    scroll-snap-type: y proximity;
}
.targets button,
.member {
    display: grid;
    align-items: center;
    font: inherit;
    border: 0;
    color: inherit;
    background: none;
    min-width: 0;
    cursor: pointer;
    border-radius: var(--zj-radius);
    outline-offset: -2px;
}
.targets button {
    /* 半径 30，描边宽 5。两端圆帽各占一圈的 1.33%，计入弧长以免 99% 提前闭合。 */
    --cap: 1.33;
    --arc: max(0.01, var(--percent) - 2 * var(--cap));
    --sweep: calc((var(--arc) + var(--cap)) * 0.01turn);
    justify-items: center;
    grid-template-columns: minmax(0, 1fr);
    align-content: center;
    scroll-snap-align: start;
    gap: 3px;
    padding: 3px;
    font-size: var(--zj-text-caption);
}
.targets button.completed {
    --cap: 0;
}
.targets :deep(.ring) {
    width: clamp(54px, 8.2vh, 86px);
    max-width: 100%;
    overflow: clip;
    isolation: isolate;
}
.targets :deep(.ring-fill) {
    stroke-dasharray: var(--arc) 100;
    transform: rotate(calc(-90deg + var(--cap) * 0.01turn));
}
@media (forced-colors: none) {
    .targets :deep(.ring-track),
    .targets :deep(.ring-fill) {
        filter: none;
    }
    .targets :deep(.ring-track) {
        stroke: color-mix(in srgb, var(--zj-ink) 11%, transparent);
    }
    .targets :deep(.ring:has(.ring-fill)::before),
    .targets button:not(.completed) :deep(.ring:has(.ring-fill)::after) {
        content: '';
        position: absolute;
        inset: 0;
        pointer-events: none;
    }
    /* 颜色始终沿整圈分布，进度只裁剪已完成的弧段。 */
    .targets :deep(.ring:has(.ring-fill)::before) {
        z-index: 1;
        background: conic-gradient(in oklab, var(--ring-low), var(--ring-high));
        mask:
            radial-gradient(closest-side, transparent 75%, black 78% 89%, transparent 92%) intersect,
            conic-gradient(transparent calc(var(--cap) * 1%), black 0 var(--sweep), transparent 0);
    }
    .targets button:not(.completed) :deep(.ring:has(.ring-fill)::after) {
        z-index: 2;
        background: radial-gradient(
            ellipse 7% 7% at 50% 8.33%,
            var(--gain) 55%,
            var(--zj-surface) 72% 85%,
            transparent
        );
        transform: rotate(var(--sweep));
    }
}
.targets :deep(.readout) {
    font-size: var(--zj-text-section);
}
.targets button > span,
.member-name,
.member small {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.targets button:hover,
.member:hover,
.targets button:focus-visible,
.member:focus-visible {
    background: var(--zj-row-hover);
}
.members {
    grid-auto-rows: minmax(33px, 20%);
    gap: 0;
}
.team {
    --team-columns: minmax(0, 1fr) clamp(72px, 21%, 96px);
}
.team.has-training {
    --team-columns: minmax(0, 1fr) repeat(2, clamp(50px, 17%, 78px)) clamp(72px, 21%, 96px);
}
.team header,
.member {
    display: grid;
    grid-template-columns: var(--team-columns);
    gap: 0;
    text-align: center;
}
.team-title,
.time-heading {
    display: flex;
    align-items: center;
    gap: 7px;
    white-space: nowrap;
}
.team-title small {
    overflow: hidden;
    text-overflow: ellipsis;
}
.team header > small {
    line-height: 1.1;
}
.time-heading {
    position: relative;
    justify-content: center;
    min-block-size: var(--zj-control-height-sm);
    padding-inline-end: 16px;
}
.time-heading .icon-button {
    position: absolute;
    inset-inline-end: 0;
}
.member {
    padding: 0;
    font-size: var(--zj-text-control);
}
.identity {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    column-gap: 9px;
    text-align: start;
    line-height: 1.22;
    padding-inline: 4px;
}
.member-name:last-child {
    grid-row: span 2;
}
.avatar {
    position: relative;
    grid-row: span 2;
    display: grid;
    place-items: center;
    width: clamp(24px, 3.5vh, 36px);
    aspect-ratio: 1;
    background: var(--zj-control-track);
    border-radius: 50%;
    color: var(--zj-ink);
}
.avatar.online::after {
    content: '';
    position: absolute;
    right: -1px;
    bottom: -1px;
    width: 8px;
    height: 8px;
    border: 1.5px solid var(--zj-surface);
    background: color-mix(in srgb, #29af71 80%, var(--gain));
    border-radius: 50%;
}
.avatar img {
    width: 100%;
    height: 100%;
    object-fit: contain;
}
.duration {
    padding-inline-end: 16px;
    color: var(--zj-ink);
}
.duration.online {
    color: var(--gain);
}
@container overview (min-width:1080px) {
    .targets {
        grid-template-columns: repeat(auto-fit, minmax(108px, 1fr));
    }
}
@container overview (max-width:810px) {
    .dashboard {
        grid-template-columns: minmax(0, 1.22fr) minmax(0, 1fr);
    }
    .dashboard > section {
        --zj-panel-padding: 10px 12px;
    }
    .targets {
        grid-template-columns: repeat(auto-fit, minmax(80px, 1fr));
    }
}
@container overview (max-width:705px) {
    .dashboard {
        grid-template-columns: minmax(0, 1fr);
    }
}
@media (min-height: 741px) and (max-height: 810px) {
    .dashboard {
        --overview-plot-height: clamp(230px, 31vh, 250px);
    }
    .dashboard > section {
        --zj-panel-padding: 10px 14px;
        gap: 6px;
    }
}
@media (max-height: 740px) {
    .dashboard {
        --overview-plot-height: 196px;
        --overview-list-height: 218px;
        gap: 9px;
    }
    .dashboard > section {
        --zj-panel-padding: 8px 12px;
        gap: 5px;
    }
    .targets :deep(.ring) {
        width: 46px;
    }
    .targets button {
        gap: 0;
        padding: 1px 3px;
    }
    .avatar {
        width: 25px;
    }
    .targets :deep(.readout) {
        font-size: var(--zj-text-caption);
    }
    .identity small {
        font-size: var(--zj-text-fine);
    }
}
</style>
