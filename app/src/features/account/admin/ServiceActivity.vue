<script setup lang="ts">
import { formatDateTime, t } from '../../../localization'
import { MetricCard, SectionHeader, StatusBadge, SurfacePanel } from '../../../ui'
import type { Overview } from './admin-api'

defineProps<{ data: Overview }>()
const labels = {
    'project-todos': 'admin.tasks',
    notes: 'admin.notes',
    bookmarks: 'admin.bookmarks',
    habits: 'admin.habits',
    agent: 'admin.providers',
    service: 'admin.service',
    login: 'admin.login',
    users: 'nav.users',
    invites: 'nav.invites',
    sessions: 'admin.devices',
} as const

function label(key: string) {
    return Object.hasOwn(labels, key) ? t(labels[key as keyof typeof labels]) : key
}
</script>

<template>
    <SurfacePanel variant="quiet">
        <SectionHeader
            :title="t('admin.service')"
            :description="t('admin.started', { time: formatDateTime(data.activity.startedAt) })"
        />
        <div class="counters">
            <MetricCard variant="plain" :label="t('admin.requests')" :value="data.activity.requests" />
            <MetricCard variant="plain" :label="t('admin.duration')" :value="data.activity.meanMs ?? '—'" unit="ms" />
            <MetricCard variant="plain" :label="t('admin.errors')" :value="data.activity.errors" />
            <MetricCard variant="plain" :label="t('admin.loginFailures')" :value="data.activity.loginFailures" />
        </div>
    </SurfacePanel>
    <SurfacePanel variant="quiet">
        <SectionHeader :title="t('admin.sync')" :description="t('admin.syncHint')" />
        <table>
            <thead>
                <tr>
                    <th>{{ t('admin.module') }}</th>
                    <th>{{ t('admin.requests') }}</th>
                    <th>{{ t('admin.failure') }}</th>
                    <th>{{ t('admin.success') }}</th>
                </tr>
            </thead>
            <tbody>
                <tr v-for="(item, key) in data.activity.sync" :key="key">
                    <td>{{ label(key) }}</td>
                    <td>{{ item.requests }}</td>
                    <td>{{ item.failed }}</td>
                    <td>{{ item.requests ? ((1 - item.failed / item.requests) * 100).toFixed(1) + '%' : '—' }}</td>
                </tr>
            </tbody>
        </table>
    </SurfacePanel>
    <div class="pair">
        <SurfacePanel variant="quiet">
            <SectionHeader :title="t('admin.versions')" :description="t('admin.versionsHint')" />
            <p v-if="!data.versions.length">{{ t('admin.noDevices') }}</p>
            <p v-for="entry in data.versions" :key="entry.version">
                <span>{{ entry.version || t('admin.unknown') }}</span><span>{{ entry.amount }}</span>
            </p>
        </SurfacePanel>
        <SurfacePanel variant="quiet">
            <SectionHeader :title="t('admin.recentIssues')" />
            <p v-if="!data.activity.incidents.length">{{ t('admin.noIssues') }}</p>
            <p v-for="(entry, index) in data.activity.incidents" :key="index">
                <span>{{ formatDateTime(entry.at) }} · {{ label(entry.kind) }}</span
                ><StatusBadge class="http-code" tone="warning">HTTP {{ entry.status }}</StatusBadge>
            </p>
        </SurfacePanel>
        <SurfacePanel variant="quiet">
            <SectionHeader :title="t('admin.announcement')" />
            <p>{{ data.announcement || t('admin.none') }}</p>
        </SurfacePanel>
        <SurfacePanel variant="quiet">
            <SectionHeader :title="t('admin.permissions')" />
            <p>{{ data.permissions.map(label).join(' · ') || t('admin.readOnly') }}</p>
        </SurfacePanel>
    </div>
</template>

<style scoped>
.pair,
.counters {
    display: grid;
    gap: 14px;
    grid-template-columns: repeat(2, minmax(0, 1fr));
}
.counters {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    --zj-metric-number-size: 26px;
    margin-top: 16px;
}
p {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    margin: 10px 0 0;
    overflow-wrap: anywhere;
    white-space: pre-line;
}
.http-code {
    white-space: nowrap;
    flex-shrink: 0;
}
table {
    margin-top: 10px;
    width: 100%;
    border-collapse: collapse;
}
th,
td {
    font-weight: 400;
    text-align: end;
    border-bottom: 1px solid var(--zj-border);
    padding-block: 7px;
}
th {
    color: var(--zj-ui-muted);
}
th:first-child,
td:first-child {
    text-align: start;
}
@container (width < 560px) {
    .pair {
        grid-template-columns: minmax(0, 1fr);
    }
    .counters {
        grid-template-columns: repeat(2, minmax(0, 1fr));
    }
}
</style>
