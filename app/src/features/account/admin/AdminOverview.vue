<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
import { formatDateTime, t } from '../../../localization'
import {
    Button,
    EmptyState,
    IconButton,
    InlineNotice,
    LoadingState,
    MetricCard,
    PageHeading,
    SectionHeader,
    SegmentedControl,
    StatusBadge,
    SurfacePanel,
    TrendChart,
    ZhijianIcons,
    vTooltip,
} from '../../../ui'
import { errorMessage } from '../account'
import { eventName, inviteStates, type AdminApi, type Destination, type Overview } from './admin-api'
import ServiceActivity from './ServiceActivity.vue'

const props = defineProps<{ admin: AdminApi; title: string; description: string; monitor: boolean }>()
const emit = defineEmits<{ open: [destination: Destination] }>()
const data = shallowRef<Overview>()
const busy = ref(false)
const error = ref('')
const range = ref('7')
const points = computed(
    () =>
        data.value?.trend.slice(-Number(range.value)).map((row) => ({
            id: row.day,
            label: row.day,
            tickLabel: row.day.slice(5).replace('-', '/'),
            line: row.logins,
            bar: row.registrations,
        })) ?? [],
)
const states = Object.keys(inviteStates) as (keyof typeof inviteStates)[]
const metrics = computed(() => {
    const d = data.value
    if (!d) return []
    const today = d.trend[d.trend.length - 1]
    return [
        {
            label: t('admin.registered'),
            value: d.users,
            note: t('admin.todayAdded', { count: today.registrations }),
            icon: ZhijianIcons.CharactersIcon,
            link: { view: 'users' },
        },
        {
            label: t('admin.today'),
            value: today.logins,
            note: t('admin.unique'),
            icon: ZhijianIcons.ChartLineIcon,
            link: { view: 'users', filters: { status: 'today' } },
        },
        {
            label: t('admin.available'),
            value: d.invites.available,
            note: t('admin.expiryCount', { count: d.invites.expiring }),
            icon: ZhijianIcons.ArchiveIcon,
            link: { view: 'invites', filters: { status: 'available' } },
        },
        {
            label: t('admin.sessions'),
            value: d.sessions,
            note: t('admin.owners', { count: d.owners }),
            icon: ZhijianIcons.WorkspaceIcon,
            link: { view: 'sessions' },
        },
    ] as const
})

let disposed = false
onBeforeUnmount(() => {
    disposed = true
})
async function refresh() {
    if (busy.value) return
    busy.value = true
    error.value = ''
    try {
        const result = await props.admin.overview()
        if (!disposed) data.value = result
    } catch (cause) {
        data.value = undefined
        error.value = errorMessage(cause)
    } finally {
        busy.value = false
    }
}
void refresh()
</script>

<template>
    <div class="overview">
        <PageHeading
            :title="title"
            :description="data ? t('admin.updated', { time: formatDateTime(data.updatedAt) }) : description"
        >
            <template #actions>
                <IconButton
                    :icon="ZhijianIcons.RefreshIcon"
                    :label="t('admin.refresh')"
                    v-tooltip="t('admin.refresh')"
                    :disabled="busy"
                    @click="refresh"
                />
                <Button
                    v-if="!monitor && data?.permissions.includes('invites')"
                    variant="primary"
                    @click="emit('open', { view: 'invites', generate: true })"
                    >{{ t('admin.generate') }}</Button
                >
            </template>
        </PageHeading>
        <InlineNotice v-if="error" role="alert" tone="danger"
            >{{ error
            }}<template #actions
                ><Button size="sm" @click="refresh">{{ t('common.retry') }}</Button></template
            ></InlineNotice
        >
        <LoadingState v-else-if="!data" :label="t('common.loading')" />
        <ServiceActivity v-else-if="monitor" :data="data" />
        <template v-else>
            <div class="metrics">
                <SurfacePanel v-for="item in metrics" :key="item.label" variant="quiet" class="metric">
                    <MetricCard variant="plain" :label="item.label" :value="item.value" />
                    <component :is="item.icon" class="zj-icon" aria-hidden="true" />
                    <small>{{ item.note }}</small>
                    <button type="button" :aria-label="item.label" @click="emit('open', item.link)" />
                </SurfacePanel>
            </div>
            <div class="columns">
                <SurfacePanel variant="quiet" class="graph">
                    <SectionHeader :title="t('admin.trend')">
                        <template #actions>
                            <SegmentedControl
                                v-model="range"
                                :label="t('admin.range')"
                                :options="[
                                    { value: '7', label: t('admin.week') },
                                    { value: '30', label: t('admin.month') },
                                ]"
                            />
                        </template>
                    </SectionHeader>
                    <TrendChart
                        :label="t('admin.trend')"
                        :points="points"
                        :line-label="t('admin.logins')"
                        :bar-label="t('admin.registrations')"
                        :category-label="t('admin.trendDate')"
                        :data-label="t('admin.trendData')"
                        :empty-label="t('admin.noTrend')"
                        :missing-label="t('admin.trendMissing')"
                    />
                </SurfacePanel>
                <SurfacePanel variant="quiet" class="distribution">
                    <SectionHeader :title="t('admin.distribution')">
                        <template #actions
                            ><Button variant="ghost" size="sm" @click="emit('open', { view: 'batches' })">{{
                                t('admin.allBatches')
                            }}</Button></template
                        >
                    </SectionHeader>
                    <div class="meter" aria-hidden="true">
                        <span v-for="key in states" :key="key" :class="key" :style="{ flex: data.invites[key] }" />
                    </div>
                    <button
                        v-for="key in states"
                        :key="key"
                        type="button"
                        class="stat"
                        @click="emit('open', { view: 'invites', filters: { status: key } })"
                    >
                        <i :class="key" />{{ t(inviteStates[key]) }}<span>{{ data.invites[key] }}</span>
                    </button>
                    <button
                        v-if="data.invites.expiring"
                        type="button"
                        class="expiring"
                        @click="emit('open', { view: 'invites', filters: { status: 'expiring' } })"
                    >
                        {{ t('admin.expiryCount', { count: data.invites.expiring }) }} <span aria-hidden="true">›</span>
                    </button>
                </SurfacePanel>
            </div>
            <SurfacePanel variant="quiet">
                <SectionHeader :title="t('admin.latest')">
                    <template #actions
                        ><Button variant="ghost" size="sm" @click="emit('open', { view: 'audit' })">{{
                            t('admin.allLogs')
                        }}</Button></template
                    >
                </SectionHeader>
                <EmptyState v-if="!data.recent.length" class="empty" :title="t('admin.emptyLog')" />
                <div class="event" v-for="row in data.recent" :key="row.id">
                    <small>{{ formatDateTime(String(row.created_at)) }}</small>
                    <span>{{ row.username }}</span>
                    <StatusBadge
                        :tone="row.action === 'user.disable' || row.action === 'invite.revoke' ? 'warning' : 'neutral'"
                        >{{ eventName(row.action) }}</StatusBadge
                    >
                    <span>{{ row.target_name ?? row.target }}</span>
                </div>
            </SurfacePanel>
        </template>
    </div>
</template>

<style scoped>
.overview {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--zj-page-gap);
    container-type: inline-size;
    font-size: var(--zj-text-control);
}
.metrics,
.columns {
    display: grid;
    gap: 12px;
    grid-template-columns: repeat(4, minmax(0, 1fr));
}
.columns {
    grid-template-columns: minmax(0, 1.65fr) minmax(250px, 1fr);
}
.metric {
    --zj-metric-number-size: 34px;
    display: grid;
    gap: 6px;
    position: relative;
}
.metric .zj-icon {
    position: absolute;
    inset: 15px 14px auto auto;
    width: 17px;
    height: 17px;
    color: var(--zj-ui-muted);
}
.metric :deep(.metric-label) {
    padding-inline-end: 19px;
}
.metric button {
    position: absolute;
    inset: 0;
    border-radius: inherit;
}
:where(button:not(.zj-button)) {
    border: 0;
    font: inherit;
    color: inherit;
    background: transparent;
    padding: 0;
    cursor: pointer;
    border-radius: 6px;
}
button:focus-visible {
    outline: 2px solid var(--zj-focus);
    outline-offset: 1px;
}
.metric button:hover {
    box-shadow: inset 0 0 0 1px var(--zj-focus);
}
small {
    font-size: var(--zj-text-caption);
    color: var(--zj-ui-muted);
}
.graph,
.distribution {
    display: flex;
    flex-direction: column;
}
.graph {
    gap: 10px;
    --zj-chart-height: 118px;
}
.stat:hover {
    background: var(--zj-control-track);
}
.meter {
    display: flex;
    overflow: hidden;
    margin: 16px 0 10px;
    height: 10px;
    background: var(--zj-control-track);
    border-radius: 5px;
}
.available {
    background: var(--zj-status-success-ink);
}
.used {
    background: var(--zj-chart-current-edge);
}
.expired {
    background: var(--zj-chart-time-event);
}
.revoked {
    background: var(--zj-muted);
}
.stat,
.expiring {
    padding: 6px;
    display: flex;
    align-items: center;
    gap: 8px;
    text-align: start;
}
.stat span,
.expiring span {
    margin-inline-start: auto;
}
.stat i {
    width: 9px;
    height: 9px;
    border-radius: 3px;
}
.expiring {
    background: var(--zj-status-warning-surface);
    color: var(--zj-status-warning-ink);
    margin-top: 6px;
    padding-inline: 10px;
}
.event {
    display: grid;
    grid-template-columns: 1.15fr 0.8fr 1fr 1.2fr;
    padding: 10px 0;
    border-bottom: 1px solid var(--zj-border);
    gap: 8px;
    justify-items: start;
    align-items: center;
    overflow-wrap: anywhere;
}
.event:last-child {
    border: none;
    padding-bottom: 0;
}
.empty {
    padding-block: 28px;
    margin: auto;
}
@container (width < 710px) {
    .metrics,
    .columns {
        gap: 8px;
    }
    .metric {
        --zj-panel-padding: 10px;
        --zj-metric-number-size: 28px;
    }
    .metric .zj-icon {
        display: none;
    }
    .metric :deep(.metric-label) {
        padding: 0;
    }
    .columns {
        grid-template-columns: minmax(0, 1.4fr) minmax(210px, 1fr);
        --zj-panel-padding: 12px;
    }
    .columns :deep(.section-copy) {
        flex-basis: auto;
    }
}
@container (width < 545px) {
    .metrics,
    .event {
        grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .columns {
        grid-template-columns: minmax(0, 1fr);
    }
}
</style>
