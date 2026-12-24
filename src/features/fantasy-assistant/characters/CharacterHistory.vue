<script setup lang="ts">
import { computed, reactive, ref, shallowRef, useId, watch } from 'vue'

import type { CharacterDraft, CharacterProfile, CharacterStore } from '../../../contracts/characters'
import { activeLocale, formatDateTime, t } from '../../../localization'
import { Button, Disclosure, SelectField, StatusBadge, SurfacePanel } from '../../../ui'
import { ArchiveIcon, ArrowRightIcon, ChartLineIcon, HistoryIcon, RecentIcon } from '../../../ui/icons'
import { schoolEmblems } from '../game-asset-catalog'
import CharacterIcon from './CharacterIcon.vue'
import { metricIcon } from './game-icons'
import { metricKey } from './metrics'
import CharacterHistoryAsset from './CharacterHistoryAsset.vue'
import { compareProfiles } from './growth-history'
import { profileLabel } from './roster'

const props = defineProps<{ roles: CharacterDraft[]; initial: string; store: CharacterStore; nameOnly?: boolean }>()
const role = ref(props.initial)
const options = computed(() =>
    props.roles.map((r) => ({ value: r.id, label: props.nameOnly ? r.name : profileLabel(r, props.roles) })),
)
const versions = shallowRef<CharacterProfile[]>([])
const loading = ref(false)
const failed = ref(false)
const retry = ref(0)
const expanded = ref<Record<number, boolean>>({})
const selected = computed(() => props.roles.find((item) => item.id === role.value))
const pair = reactive({ before: '', after: '' })
const pairId = useId()
const latest = computed(() => ({
    before: String(versions.value[1]?.revision ?? ''),
    after: String(versions.value[0]?.revision ?? ''),
}))
const atLatest = computed(() => pair.before === latest.value.before && pair.after === latest.value.after)
const numbers = computed(() => new Intl.NumberFormat(activeLocale.value))
const choices = computed(() =>
    versions.value.map((v) => ({ value: String(v.revision), label: `v${v.revision} · ${formatDateTime(v.savedAt)}` })),
)
const changes = computed(() => {
    const first = versions.value.find((v) => v.revision === Number(pair.before))
    const last = versions.value.find((v) => v.revision === Number(pair.after))
    return first && last ? compareProfiles(first.draft, last.draft) : undefined
})
const count = computed(() => (changes.value ? changes.value.rows.length + changes.value.assets.length : 0))
const sides = [
    { key: 'before', title: 'fantasy.growth.previous', icon: HistoryIcon },
    { key: 'after', title: 'fantasy.growth.updated', icon: ChartLineIcon },
] as const
const groups = ['equipment', 'pets'] as const

function display(value: string | number | null | undefined) {
    if (typeof value === 'number') return numbers.value.format(value)
    return value || '—'
}

function showLatest() {
    Object.assign(pair, latest.value)
    document.getElementById(`${pairId}-before`)?.focus({ preventScroll: true })
}

watch(
    [role, retry],
    async ([id], _, onCleanup) => {
        let active = true
        onCleanup(() => {
            active = false
        })
        failed.value = false
        loading.value = true
        expanded.value = {}
        versions.value = []
        try {
            const result = await props.store.history(id)
            if (!active) return
            versions.value = result
            Object.assign(pair, latest.value)
            if (result.length === 1) expanded.value[result[0].revision] = true
        } catch {
            if (active) failed.value = true
        } finally {
            if (active) loading.value = false
        }
    },
    { immediate: true },
)

function summary(draft: CharacterDraft) {
    return [
        draft.name,
        !props.nameOnly && draft.server,
        draft.school,
        draft.guild,
        draft.gameId && `ID ${draft.gameId}`,
        draft.level == null ? t('fantasy.roster.noLevel') : t('fantasy.roster.levelValue', { level: draft.level }),
    ]
        .filter(Boolean)
        .join(' · ')
}
</script>

<template>
    <div class="growth">
        <div class="toolbar">
            <span v-if="selected" class="avatar" aria-hidden="true">
                <CharacterIcon
                    :src="schoolEmblems.get(selected.school.trim())"
                    :fallback="Array.from(selected.name)[0] ?? ''"
                    width="36"
                    height="36"
                />
            </span>
            <SelectField v-model="role" :label="t('fantasy.growth.role')" :options="options" truncate autofocus />
            <span v-if="selected?.school" class="school">{{ selected.school }}</span>
            <span v-if="selected?.level != null">{{ t('fantasy.roster.levelValue', { level: selected.level }) }}</span>
            <div v-if="changes" class="tools">
                <span v-if="count" role="status">{{ t('fantasy.growth.changes', { count }, count) }}</span>
                <Button v-if="!atLatest" size="sm" @click="showLatest">
                    <template #icon><RecentIcon class="zj-icon" /></template>{{ t('fantasy.growth.latest') }}
                </Button>
            </div>
        </div>
        <span v-if="loading" role="status">{{ t('fantasy.link.loading') }}</span>
        <div v-else-if="failed" role="alert">
            {{ t('fantasy.growth.failed') }} <Button size="sm" @click="retry++">{{ t('common.retry') }}</Button>
        </div>
        <span v-else-if="!versions.length">{{ t('fantasy.growth.empty') }}</span>
        <template v-else>
            <div v-if="changes" class="changes" :style="{ '--lines': 1 + count }">
                <SurfacePanel
                    v-for="{ key: side, title, icon } in sides"
                    :key="side"
                    as="section"
                    variant="glass"
                    class="version"
                    :class="side"
                    :aria-label="t(title)"
                >
                    <header>
                        <component :is="icon" class="zj-icon" aria-hidden="true" />
                        <h3>{{ t(title) }}</h3>
                        <SelectField
                            v-model="pair[side]"
                            :id="`${pairId}-${side}`"
                            :label="t(`fantasy.growth.${side}`)"
                            :options="choices"
                            truncate
                        />
                    </header>
                    <div
                        v-for="row in changes.rows"
                        :key="row.metric ? metricKey(row.metric) : row.label"
                        class="change"
                    >
                        <span class="field">
                            <CharacterIcon
                                v-if="row.metric"
                                :src="metricIcon(row.metric)"
                                fallback=""
                                width="22"
                                height="22"
                            />
                            {{ row.label }}
                            <small v-if="row.metric">{{ t(`fantasy.goals.groupName.${row.metric.group}`) }}</small>
                        </span>
                        <span class="reading">{{ display(row[side]) }}</span>
                        <template v-if="side === 'after'">
                            <StatusBadge v-if="row.delta != null" :tone="row.delta > 0 ? 'success' : 'warning'">
                                {{ row.delta > 0 ? '+' : '' }}{{ display(row.delta) }}
                            </StatusBadge>
                            <StatusBadge v-else-if="row.after == null || row.after === ''">{{
                                t('fantasy.growth.cleared')
                            }}</StatusBadge>
                            <StatusBadge v-else-if="row.before == null || row.before === ''" tone="success">{{
                                t('fantasy.growth.added')
                            }}</StatusBadge>
                        </template>
                    </div>
                    <div v-for="part in changes.assets" :key="part.group + part.label" class="asset-block">
                        <h3>{{ part.label }}</h3>
                        <CharacterHistoryAsset
                            v-for="(item, i) in part[side]"
                            :key="i"
                            :group="part.group"
                            :asset="item"
                        />
                        <span v-if="!part[side].length" class="empty">{{ t('fantasy.metrics.missing') }}</span>
                    </div>
                </SurfacePanel>
                <span class="direction" aria-hidden="true"><ArrowRightIcon class="zj-icon" /></span>
            </div>
            <p v-if="!count" class="empty" role="status">
                {{ t(versions.length === 1 ? 'fantasy.growth.first' : 'fantasy.growth.same') }}
            </p>
            <div class="snapshots">
                <h3>
                    <ArchiveIcon class="zj-icon" aria-hidden="true" />{{ t('fantasy.growth.snapshots')
                    }}<small>{{ versions.length }}</small>
                </h3>
                <Disclosure
                    v-for="{ revision, savedAt, draft } in versions"
                    :key="revision"
                    v-model:open="expanded[revision]"
                    :class="{ compared: pair.before === String(revision) || pair.after === String(revision) }"
                    :summary="t('fantasy.growth.version', { revision, date: formatDateTime(savedAt) })"
                >
                    <SurfacePanel v-if="expanded[revision]" variant="raised" class="snapshot">
                        <p>{{ summary(draft) }}</p>
                        <div v-if="draft.metrics.length" class="snapshot-grid">
                            <div v-for="metric in draft.metrics" :key="`${metric.group}:${metric.name}`" class="change">
                                <span class="field">
                                    <CharacterIcon :src="metricIcon(metric)" fallback="" width="22" height="22" />
                                    {{ metric.name }}<small>{{ t(`fantasy.goals.groupName.${metric.group}`) }}</small>
                                </span>
                                <span class="reading">{{ display(metric.value) }}</span>
                            </div>
                        </div>
                        <template v-for="group in groups" :key="group">
                            <h3 v-if="draft[group].length">{{ t(`fantasy.roster.${group}`) }}</h3>
                            <div v-if="draft[group].length" class="snapshot-grid">
                                <CharacterHistoryAsset
                                    v-for="(item, i) in draft[group]"
                                    :key="i"
                                    :group="group"
                                    :asset="item"
                                />
                            </div>
                        </template>
                    </SurfacePanel>
                </Disclosure>
            </div>
        </template>
    </div>
</template>

<style scoped>
.growth,
.snapshots,
.snapshot {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    overflow-wrap: anywhere;
}
.growth {
    gap: 16px;
    container: growth / inline-size;
    font-size: var(--zj-text-control, 13px);
    font-variant-numeric: tabular-nums;
}
.toolbar,
.tools,
header,
.change,
.field,
h3 {
    display: flex;
    align-items: center;
    gap: 8px;
}
.toolbar,
.field {
    flex-wrap: wrap;
}
.toolbar {
    gap: 10px;
    color: var(--zj-muted);
}
.toolbar > .zj-field {
    inline-size: min(250px, 72%);
}
.toolbar :deep(.zj-field-label),
header :deep(.zj-field-label) {
    position: absolute;
    clip-path: inset(50%);
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
}
.avatar {
    display: grid;
    place-items: center;
    flex: none;
    inline-size: 36px;
    block-size: 36px;
    overflow: hidden;
    border-radius: 50%;
    background: var(--zj-inverse-surface);
    color: var(--zj-inverse-ink);
    box-shadow: var(--zj-compact-shadow);
    font-size: var(--zj-text-subtitle);
}
.school {
    color: var(--zj-ink);
}
.tools {
    margin-inline-start: auto;
    gap: 14px;
}
.changes,
.snapshot-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: 20px;
}
.changes {
    position: relative;
}
.version {
    --zj-panel-padding: 14px 18px;
    display: grid;
    grid-row: span var(--lines);
    grid-template-rows: subgrid;
    grid-template-columns: minmax(0, 1fr);
}
.version,
.snapshot {
    --zj-panel-radius: 14px;
}
.version.after {
    --zj-panel-background:
        linear-gradient(125deg, color-mix(in srgb, var(--zj-control-on) 10%, transparent), transparent 65%),
        var(--zj-panel-glass);
    border-color: color-mix(in srgb, var(--zj-control-on) 30%, var(--zj-border));
}
header {
    min-inline-size: 0;
    padding-block-end: 12px;
}
header .zj-icon,
.snapshots > h3 .zj-icon {
    inline-size: 18px;
    block-size: 18px;
    color: var(--zj-muted);
}
.after header .zj-icon,
.after h3 {
    color: var(--zj-focus);
}
header .zj-field {
    margin-inline-start: auto;
    inline-size: min(70%, 270px);
}
.direction {
    position: absolute;
    inset-block-start: 18px;
    inset-inline-start: 50%;
    translate: -50%;
    display: grid;
    place-items: center;
    inline-size: 28px;
    block-size: 28px;
    border: 1px solid var(--zj-border);
    border-radius: 50%;
    background: var(--zj-select-menu);
    color: var(--zj-focus);
    box-shadow: var(--zj-button-secondary-shadow);
}
.change,
.asset-block {
    border-block-start: 1px solid var(--zj-border);
    padding-block: 9px;
}
.change {
    min-block-size: 42px;
}
.field {
    gap: 4px 8px;
    min-inline-size: 0;
    font-size: var(--zj-text-body);
}
.field :deep(img) {
    border-radius: 5px;
}
.field :deep(span:empty) {
    display: none;
}
small,
.empty {
    font-size: var(--zj-text-caption);
    color: var(--zj-muted);
}
.reading {
    flex: none;
    max-inline-size: 43%;
    margin-inline-start: auto;
    text-align: end;
    font-size: var(--zj-text-section);
}
.before .reading {
    color: var(--zj-muted);
}
.change .status-badge {
    flex: none;
    min-inline-size: 44px;
    max-width: 37%;
    justify-content: center;
    font-size: var(--zj-text-caption);
}
.asset-block {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    gap: 10px;
    padding-block: 14px;
}
header:only-child {
    padding-block-end: 0;
}
.asset-block :deep(.history-asset + .history-asset) {
    border-block-start: 1px dashed var(--zj-border);
    padding-block-start: 10px;
}
h3,
p {
    margin: 0;
    font-size: var(--zj-text-section);
    font-weight: 400;
}
.snapshots {
    gap: 2px;
}
.snapshots > h3 {
    margin-block: 2px 6px;
}
.snapshots h3 small {
    padding: 2px 7px;
    background: var(--zj-panel-quiet-background);
    border-radius: var(--zj-radius);
}
.snapshots :deep(details) {
    position: relative;
    padding-inline-start: 22px;
}
.snapshots :deep(details:not(:last-child))::before {
    content: '';
    position: absolute;
    inset: 17px auto -19px 8px;
    border-inline-start: 1px solid var(--zj-border);
}
.snapshots :deep(summary) {
    inline-size: 100%;
    gap: 9px;
    padding: 8px 10px;
    border-radius: var(--zj-radius);
}
.snapshots :deep(summary)::before {
    content: '';
    position: absolute;
    inset: 13px auto auto 5px;
    inline-size: 7px;
    block-size: 7px;
    border-radius: 50%;
    background: var(--zj-control-off);
}
.snapshots :deep(.compared summary)::before {
    background: var(--zj-control-on);
}
.snapshots :deep(.disclosure-chevron) {
    order: 1;
    margin-inline-start: auto;
}
.snapshots :deep(summary:hover),
.snapshots :deep(details[open] > summary) {
    background: var(--zj-menu-hover);
}
.snapshot {
    margin-block: 6px 10px;
}
.snapshot-grid {
    row-gap: 4px;
}
.snapshot-grid > .history-asset {
    padding: 12px;
    border-radius: var(--zj-radius);
    background: var(--zj-panel-quiet-background);
}
@container growth (max-width: 760px) {
    header {
        flex-wrap: wrap;
    }
    header .zj-field {
        inline-size: 100%;
    }
    .version {
        --zj-panel-padding: 10px;
    }
    .direction {
        display: none;
    }
}
@container growth (max-width: 560px) {
    .change {
        flex-wrap: wrap;
        gap: 4px;
    }
    .change > :first-child {
        flex-basis: 100%;
    }
}
@container growth (max-width: 470px) {
    .changes,
    .snapshot-grid {
        grid-template-columns: minmax(0, 1fr);
        row-gap: 10px;
    }
    .version {
        grid-row: auto;
        grid-template-rows: none;
    }
}
</style>
