<script setup lang="ts">
import { computed, ref, shallowRef, onMounted } from 'vue'
import { coinUnits } from '../earnings/earnings-ledger'
import { activeLocale, t, type MessageKey } from '../../../localization'
import { Button, Dialog, InlineNotice, SegmentedControl, SurfacePanel } from '../../../ui'
import { ArchiveIcon, CloudIcon, CloudCheckIcon, CloudAlertIcon, HistoryIcon, RefreshIcon } from '../../../ui/icons'
import type { Choice, Difference, Preview, SyncReview, Timeline } from '../sync-review'

const { manager } = defineProps<{ manager: SyncReview }>()
const busy = ref(false)
const message = ref('')
const done = ref(false)
const data = shallowRef<Timeline>()
const preview = shallowRef<Preview>()
const choice = ref<Choice>()
const tab = ref('points')
const offset = ref(0)
const name = ref('')
const tabs = computed(() => [
    { value: 'points', label: t('fantasy.sync.recover') },
    { value: 'devices', label: t('fantasy.sync.devices') },
])
const options: Record<Choice, MessageKey> = {
    local: 'fantasy.sync.prioritizeLocal',
    cloud: 'fantasy.sync.prioritizeCloud',
    restore: 'fantasy.sync.restore',
    replaceLocal: 'fantasy.sync.replaceLocal',
    replaceCloud: 'fantasy.sync.replaceCloud',
}
const kinds: Record<string, MessageKey> = {
    profile: 'nav.characters',
    history: 'fantasy.sync.history',
    goal: 'nav.goals',
    order: 'fantasy.sync.order',
    adjustment: 'fantasy.sync.adjustment',
    warehouse: 'nav.warehouse',
    item: 'fantasy.localCopy.items',
    price: 'fantasy.localCopy.quotes',
    stock: 'fantasy.localCopy.stock',
    movement: 'fantasy.sync.trade',
    account: 'nav.accounts',
    role: 'fantasy.localCopy.roles',
    link: 'fantasy.sync.link',
    preset: 'fantasy.localCopy.presets',
    card: 'fantasy.sync.point',
    earning: 'nav.earnings',
    timer: 'fantasy.sync.timer',
    session: 'fantasy.localCopy.sessions',
}
const points = computed(() =>
    [
        ...(data.value?.points ?? []).map((p) => ({ point: p.seq, local: undefined, at: p.at })),
        ...(data.value?.local ?? []).map((p) => ({ point: undefined, local: p.id, at: p.at })),
    ].sort((a, b) => b.at - a.at),
)
const devices = computed(() => {
    const rows = data.value?.devices ?? []
    if (!data.value || rows.some((d) => d.device === data.value?.device)) return rows
    return [{ device: data.value.device, seq: 0, at: 0 }, ...rows]
})
const date = (at: number) =>
    new Date(at).toLocaleString(activeLocale.value, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    })
function brief(row: Difference, side: 'local' | 'target') {
    const value = row[side]
    if (!value) return t('fantasy.sync.missing')
    const other = row[side === 'local' ? 'target' : 'local']
    if (typeof value.unitCoins === 'number' && (row.kind === 'preset' || row.kind === 'card')) {
        return row.kind === 'preset'
            ? String(value.name) +
                  ' · ' +
                  t('fantasy.ledger.coins', { n: value.unitCoins.toLocaleString(activeLocale.value) })
            : t('fantasy.ledger.rateShort', { n: coinUnits(value.unitCoins) })
    }
    if (row.kind === 'timer')
        return (
            t('fantasy.sync.device', { id: String(value.device).slice(0, 6) }) + ' · ' + date(Number(value.startedAt))
        )
    function diff(a: unknown, b: unknown, key = ''): string[] {
        if (a === b) return []
        if (a && typeof a === 'object') {
            const fields = Object.entries(a).filter(([key]) => !['revision', 'savedAt', 'recordedAt'].includes(key))
            return fields.flatMap(([key, val]) => diff(val, (b as Record<string, unknown> | undefined)?.[key], key))
        }
        if (key === 'level') return [t('fantasy.goals.rank') + ' ' + a]
        if (key === 'amountCoins' || key === 'costCoins')
            return [t('fantasy.ledger.coins', { n: Number(a).toLocaleString(activeLocale.value) })]
        return a == null || a === '' ? [] : [String(a)]
    }
    const label = value.name ?? (value.draft as { name?: string })?.name ?? (value.asset as { name?: string })?.name
    return [...new Set([label, ...diff(value, other)].filter(Boolean))].join(' · ') || '—'
}
async function run(task: () => Promise<void>) {
    if (busy.value) return
    busy.value = true
    message.value = ''
    try {
        await task()
    } catch (cause) {
        message.value = t(
            cause === 'data-changed'
                ? 'fantasy.sync.stale'
                : cause === 'sync-pending'
                  ? 'fantasy.sync.newer'
                  : cause === 'backup-too-large'
                    ? 'fantasy.sync.large'
                    : 'fantasy.sync.unavailable',
        )
        choice.value = undefined
        preview.value = undefined
    } finally {
        busy.value = false
    }
}
function refresh(sync = false) {
    void run(async () => {
        if (sync) await manager.sync()
        data.value = await manager.load()
        done.value = sync && !manager.error.value
    })
}
function inspect(point?: number, local?: number, at?: number) {
    const latest = data.value?.latest
    if (latest === undefined) return
    void run(async () => {
        done.value = false
        offset.value = 0
        name.value = at ? date(at) : t('fantasy.sync.version', { n: latest })
        preview.value = await manager.preview({ latest, point, local })
    })
}
function turn(delta: number) {
    const token = preview.value?.token
    if (!token) return
    void run(async () => {
        preview.value = await manager.preview({ token, offset: offset.value + delta })
        offset.value += delta
    })
}
function back() {
    if (choice.value) choice.value = undefined
    else preview.value = undefined
}
function confirm() {
    const target = preview.value,
        decision = choice.value
    if (!target || !decision) return
    void run(async () => {
        await manager.apply(target, decision)
        choice.value = undefined
        preview.value = undefined
        data.value = await manager.load()
        done.value = true
    })
}
onMounted(() => refresh())
</script>
<template>
    <Dialog
        v-model:open="manager.open.value"
        :title="t('fantasy.sync.dialog')"
        :close-label="t('common.closeDialog')"
        :dismissible="!busy"
        size="lg"
    >
        <div class="sync-body" :aria-busy="busy">
            <InlineNotice v-if="message" tone="danger" role="alert">{{ message }}</InlineNotice>
            <template v-if="preview">
                <div class="line">
                    <span
                        >{{ preview.restore ? t('fantasy.sync.preview') : t('fantasy.sync.review') }} · {{ name }}</span
                    >
                    <small>{{ t('fantasy.sync.summary', { n: preview.total, conflicts: preview.conflicts }) }}</small>
                </div>
                <div v-if="preview.total" :key="offset" class="scroll diff">
                    <div class="pair headers">
                        <span>{{ t('fantasy.sync.record') }}</span><span>{{ t('fantasy.sync.current') }}</span
                        ><span>{{ t(preview.restore ? 'fantasy.sync.comparePoint' : 'fantasy.sync.cloud') }}</span>
                    </div>
                    <div
                        v-for="row in preview.rows"
                        :key="row.kind + ':' + row.id"
                        class="pair"
                        :class="{ clash: row.conflict }"
                    >
                        <span
                            >{{ t(kinds[row.kind] ?? 'fantasy.sync.record')
                            }}<small>{{ row.id.slice(0, 8) }}</small></span
                        >
                        <span>{{ brief(row, 'local') }}</span>
                        <span>{{ brief(row, 'target') }}</span>
                    </div>
                </div>
                <div v-else class="empty">{{ t('fantasy.sync.emptyDiff') }}</div>
                <div v-if="preview.total > 25" class="line">
                    <Button size="sm" :disabled="busy || !offset" @click="turn(-25)">{{
                        t('fantasy.sync.before')
                    }}</Button>
                    <small>{{ offset + 1 }}–{{ offset + preview.rows.length }} / {{ preview.total }}</small>
                    <Button size="sm" :disabled="busy || offset + 25 >= preview.total" @click="turn(25)">{{
                        t('fantasy.sync.after')
                    }}</Button>
                </div>
                <InlineNotice v-if="preview.blocked" tone="warning">{{ t('fantasy.sync.blocked') }}</InlineNotice>
                <InlineNotice v-else-if="choice" tone="warning" role="status">
                    {{ t(options[choice]) }} ·
                    {{
                        t(choice === 'local' || choice === 'cloud' ? 'fantasy.sync.mergeHint' : 'fantasy.sync.fullHint')
                    }}
                    {{ t('fantasy.sync.safe') }}
                </InlineNotice>
                <details v-else-if="preview.total && !preview.restore">
                    <summary>{{ t('fantasy.sync.more') }}</summary>
                    <div class="more">
                        <Button size="sm" @click="choice = 'replaceLocal'">{{ t(options.replaceLocal) }}</Button>
                        <Button size="sm" @click="choice = 'replaceCloud'">{{ t(options.replaceCloud) }}</Button>
                    </div>
                </details>
            </template>
            <template v-else-if="data">
                <SurfacePanel variant="raised" class="hero">
                    <component
                        :is="manager.error.value ? CloudAlertIcon : CloudCheckIcon"
                        class="cloud"
                        aria-hidden="true"
                    />
                    <div>
                        <span role="status">{{
                            done ? t('fantasy.sync.complete') : t('fantasy.sync.version', { n: data.latest })
                        }}</span>
                        <small>{{
                            manager.error.value ||
                            t('fantasy.sync.device', { id: data.device.slice(0, 6) }) +
                                ' · ' +
                                t('fantasy.sync.current')
                        }}</small>
                    </div>
                    <Button
                        :disabled="busy"
                        :variant="manager.conflict.value ? 'primary' : 'secondary'"
                        @click="inspect()"
                        >{{ t(manager.conflict.value ? 'fantasy.sync.resolve' : 'fantasy.sync.review') }}</Button
                    >
                </SurfacePanel>
                <div class="line">
                    <SegmentedControl v-model="tab" :label="t('fantasy.sync.manage')" :options="tabs" />
                    <Button size="sm" variant="ghost" :loading="busy" @click="refresh(true)"
                        ><template #icon><RefreshIcon class="zj-icon" /></template>{{ t('fantasy.sync.retry') }}</Button
                    >
                </div>
                <div v-if="tab === 'points'" class="scroll">
                    <div v-if="!points.length" class="empty">
                        <HistoryIcon aria-hidden="true" />{{ t('fantasy.sync.empty') }}
                    </div>
                    <div v-for="p in points" :key="p.point ? 'c' + p.point : 'l' + p.local" class="row">
                        <span class="symbol" :class="{ local: p.local }"
                            ><component :is="p.point ? CloudIcon : ArchiveIcon" class="zj-icon" aria-hidden="true"
                        /></span>
                        <span
                            >{{ t(p.point ? 'fantasy.sync.cloudPoint' : 'fantasy.sync.localPoint') }}
                            <small>#{{ p.point ?? p.local }}</small></span
                        >
                        <time>{{ date(p.at) }}</time>
                        <Button size="sm" variant="ghost" :disabled="busy" @click="inspect(p.point, p.local, p.at)">{{
                            t('fantasy.sync.view')
                        }}</Button>
                    </div>
                </div>
                <div v-else class="scroll">
                    <small>{{ t('fantasy.sync.deviceList') }}</small>
                    <div v-for="entry in devices" :key="entry.device" class="row">
                        <span class="symbol"><CloudCheckIcon class="zj-icon" /></span>
                        <span
                            >{{ t('fantasy.sync.device', { id: entry.device.slice(0, 6) })
                            }}<small v-if="entry.device === data.device">
                                · {{ t('fantasy.sync.current') }}</small
                            ></span
                        >
                        <time>{{ entry.at ? date(entry.at) : '—' }}</time>
                        <small>{{ entry.seq ? '#' + entry.seq : '—' }}</small>
                    </div>
                </div>
            </template>
            <p v-else-if="busy" role="status">{{ t('fantasy.sync.loading') }}</p>
            <Button v-else @click="refresh(true)">{{ t('common.retry') }}</Button>
        </div>
        <template v-if="preview" #footer>
            <div class="actions">
                <Button :disabled="busy" @click="back">{{ t('fantasy.sync.cancel') }}</Button>
                <template v-if="!preview.blocked && preview.total">
                    <Button v-if="choice" variant="primary" :loading="busy" @click="confirm">{{
                        t('fantasy.sync.confirm')
                    }}</Button>
                    <Button
                        v-else-if="preview.restore"
                        variant="primary"
                        :disabled="busy"
                        @click="choice = 'restore'"
                        >{{ t(options.restore) }}</Button
                    >
                    <template v-else>
                        <Button :disabled="busy" @click="choice = 'local'">{{ t(options.local) }}</Button>
                        <Button :disabled="busy" @click="choice = 'cloud'">{{ t(options.cloud) }}</Button>
                    </template>
                </template>
            </div>
        </template>
    </Dialog>
</template>
<style scoped>
.actions {
    display: flex;
    gap: 8px;
    justify-content: flex-end;
    flex-wrap: wrap;
}
.actions > :first-child {
    margin-inline-end: auto;
}
.sync-body {
    display: grid;
    gap: 14px;
    min-width: 0;
    font-size: var(--zj-text-control);
    font-variant-numeric: tabular-nums;
}
.line,
.hero,
.more {
    display: flex;
    align-items: center;
    gap: 12px;
    justify-content: space-between;
    flex-wrap: wrap;
}
.hero {
    --zj-panel-padding: 16px 20px;
    background: linear-gradient(
        112deg,
        color-mix(in srgb, var(--zj-accent) 36%, transparent),
        var(--zj-panel-quiet-background)
    );
}
.hero div {
    flex: 1;
    display: grid;
    gap: 4px;
    min-width: 0;
    overflow-wrap: anywhere;
    font-size: var(--zj-text-section);
}
.cloud {
    width: 34px;
    height: 34px;
    color: var(--zj-focus);
}
small,
time,
summary {
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
}
.scroll {
    overflow: auto;
    max-height: min(38vh, 340px);
    min-width: 0;
}
.row,
.pair {
    display: grid;
    grid-template-columns: 32px 1fr 1fr auto;
    gap: 12px;
    align-items: center;
    padding: 10px 6px;
}
.row + .row,
.pair + .pair {
    border-top: 1px solid var(--zj-border);
}
.symbol {
    display: grid;
    place-items: center;
    border-radius: var(--zj-radius);
    width: 32px;
    height: 32px;
    color: var(--zj-focus);
    background: color-mix(in srgb, var(--zj-accent) 24%, transparent);
}
.local {
    color: var(--zj-status-success-ink);
    background: color-mix(in srgb, currentColor 9%, transparent);
}
.empty {
    display: grid;
    gap: 10px;
    justify-items: center;
    color: var(--zj-muted);
    padding: 32px;
}
.empty svg {
    width: 30px;
    height: 30px;
}
.pair {
    grid-template-columns: minmax(85px, 0.65fr) repeat(2, minmax(0, 1fr));
    padding: 10px 12px;
    overflow-wrap: anywhere;
}
.pair small {
    display: block;
}
.headers {
    position: sticky;
    top: 0;
    background: var(--zj-dialog-surface, var(--zj-select-menu));
    color: var(--zj-muted);
}
.clash {
    background: color-mix(in srgb, var(--zj-status-warning-ink) 9%, transparent);
}
summary {
    width: fit-content;
    cursor: pointer;
}
.more {
    justify-content: flex-start;
    margin-top: 8px;
}
</style>
