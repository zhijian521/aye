<script setup lang="ts">
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue'
import type { CharacterAsset, CharacterProfile, CharacterStore, WarehouseItem } from '../../../contracts/characters'
import type { AccountEntry } from '../../../contracts/economy'
import type { OcrEngine } from '../../../contracts/ocr'
import { t } from '../../../localization'
import { paginationLabels } from '../../../localization/pagination'
import {
    Button,
    Dialog,
    PageHeading,
    Pagination,
    SearchField,
    SegmentedControl,
    SelectField,
    SurfacePanel,
} from '../../../ui'
import HoverFlyout from '../../../ui/HoverFlyout.vue'
import { PackageIcon, PlusIcon } from '../../../ui/icons'
import CharacterIcon from '../characters/CharacterIcon.vue'
import CharacterHistoryAsset from '../characters/CharacterHistoryAsset.vue'
import { assetIcon, equippedGear, gearSlots } from '../characters/game-icons'
import { editAsset, matchesAsset, type AssetGroup } from '../characters/assets'
import { profileLabel } from '../characters/roster'
import { formatMoney } from './money'
import WarehouseEditor from './WarehouseEditor.vue'

type Row = {
    key: string
    group: AssetGroup
    asset: CharacterAsset
    server: string
    status: 'worn' | 'idle' | 'sold'
    owner?: string
    item?: WarehouseItem
    profile?: CharacterProfile
    sale?: AccountEntry
}
const props = defineProps<{
    title: string
    store: CharacterStore
    engine?: OcrEngine
    profiles: CharacterProfile[]
    items: WarehouseItem[]
    trades: AccountEntry[]
    loading: boolean
    warning: string
}>()
const emit = defineEmits<{ refresh: []; sell: [item: WarehouseItem]; inspect: [entry: AccountEntry] }>()
const kind = ref<AssetGroup>('equipment')
const state = ref('all')
const slot = ref('')
const query = ref('')
const page = ref(1)
const editing = shallowRef<{ group: AssetGroup; current?: WarehouseItem }>()
const detail = shallowRef<Row>()
const busy = ref(false)
const error = ref('')
const gear = computed(() => kind.value === 'equipment')
const statuses = computed(() => ({
    all: t('fantasy.warehouse.all'),
    worn: t(gear.value ? 'fantasy.warehouse.worn' : 'fantasy.warehouse.carried'),
    idle: t(gear.value ? 'fantasy.warehouse.idle' : 'fantasy.warehouse.stored'),
    sold: t('fantasy.warehouse.sold'),
}))
const filters = computed(() => Object.entries(statuses.value).map(([value, label]) => ({ value, label })))
const slots = computed(() => [
    { value: '', label: t('fantasy.warehouse.slots') },
    ...gearSlots.map(({ id, name }) => ({ value: id, label: name })),
])
const rows = computed(() => {
    const output: Row[] = props.items.map((item) => ({ ...item, item, status: 'idle', key: 'stock-' + item.id }))
    const roster = props.profiles.map((profile) => profile.draft)
    for (const profile of props.profiles) {
        const draft = profile.draft
        for (const group of ['equipment', 'pets'] as const) {
            const assets = group === 'equipment' ? equippedGear(draft.equipment) : draft.pets
            for (const asset of assets) {
                output.push({
                    key: [group, draft.id, draft[group].indexOf(asset)].join(':'),
                    group,
                    asset,
                    server: draft.server,
                    status: 'worn',
                    profile,
                    owner: draft.name,
                })
            }
        }
    }
    for (const sale of props.trades) {
        if (sale.voided || !sale.warehouse) continue
        const owner = roster.find((p) => p.id === sale.characterId)
        output.push({ ...sale.warehouse, key: 'sale-' + sale.id, status: 'sold', sale, owner: owner?.name })
    }
    return output
})
const types = computed(() =>
    [
        {
            value: 'equipment',
            label: t('fantasy.roster.equipment'),
            n: rows.value.filter((row) => row.group === 'equipment').length,
        },
        { value: 'pets', label: t('fantasy.roster.pets'), n: rows.value.filter((row) => row.group === 'pets').length },
    ].map(({ value, label, n }) => ({ value, label: t('fantasy.warehouse.segment', { label, n }) })),
)
const active = computed(() => state.value !== 'all' || !!slot.value || !!query.value.trim())
const filtered = computed(() => {
    const term = query.value.trim().toLocaleLowerCase()
    return rows.value.filter((row) => {
        if (row.group !== kind.value || (state.value !== 'all' && row.status !== state.value)) return false
        const { asset } = row
        if (slot.value && (asset.slot ?? editAsset(asset).slot) !== slot.value) return false
        return matchesAsset(asset, term, row.server, row.owner)
    })
})
const grid = useTemplateRef<HTMLElement>('grid')
const capacity = ref(48)
watch(grid, (el, _, cleanup) => {
    if (!el) return
    const observer = new ResizeObserver(([entry]) => {
        const { width, height } = entry.contentRect
        const cols = Math.max(1, Math.floor((width + 6) / 88))
        const count = Math.max(1, Math.floor((height + 6) / 102))
        const next = Math.min(48, cols * count)
        if (next !== capacity.value) {
            page.value = Math.floor(((page.value - 1) * capacity.value) / next) + 1
            capacity.value = next
        }
    })
    observer.observe(el)
    cleanup(() => observer.disconnect())
})
const pages = computed(() => Math.max(1, Math.ceil(filtered.value.length / capacity.value)))
const visible = computed(() => filtered.value.slice((page.value - 1) * capacity.value, page.value * capacity.value))
watch(pages, (last) => (page.value = Math.min(page.value, last)))
watch([kind, state, slot, query], () => (page.value = 1))
watch(kind, reset)
function reset() {
    state.value = 'all'
    query.value = ''
    slot.value = ''
}
function changed() {
    if (!editing.value?.current) {
        reset()
        page.value = 1
    }
    editing.value = undefined
    emit('refresh')
}
function sell(item: WarehouseItem) {
    editing.value = undefined
    emit('sell', item)
}
function inspect(entry: AccountEntry) {
    detail.value = undefined
    emit('inspect', entry)
}
function open(row: Row) {
    if (row.item) editing.value = { group: row.group, current: row.item }
    else {
        error.value = ''
        detail.value = row
    }
}
function meta(row: Row) {
    const label = row.profile
        ? profileLabel(
              row.profile.draft,
              props.profiles.map((item) => item.draft),
          )
        : [row.owner, row.server].filter(Boolean).join(' · ')
    return [
        statuses.value[row.status],
        label,
        row.sale?.day,
        row.sale && formatMoney(row.sale.amount - row.sale.fee, row.sale.currency),
    ]
        .filter(Boolean)
        .join(' · ')
}

async function putBack(row: Row) {
    if (!row.profile || busy.value) return
    const { draft, revision } = row.profile
    const group = row.group
    const index = draft[group].indexOf(row.asset)
    if (index < 0) return
    busy.value = true
    try {
        await props.store.save({ ...draft, [group]: draft[group].filter((_, i) => i !== index) }, revision, {
            take: [],
            put: [{ group, index }],
        })
        detail.value = undefined
        emit('refresh')
    } catch (reason) {
        error.value = t(reason === 'revision-conflict' ? 'fantasy.warehouse.conflict' : 'fantasy.warehouse.failed')
        if (reason === 'revision-conflict') emit('refresh')
    } finally {
        busy.value = false
    }
}
</script>

<template>
    <PageHeading :title="title">
        <template #actions>
            <SegmentedControl v-model="kind" :label="t('fantasy.warehouse.type')" :options="types" />
            <Button
                class="add-asset"
                variant="primary"
                aria-haspopup="dialog"
                :disabled="loading || !!warning"
                @click="editing = { group: kind }"
            >
                <template #icon><PlusIcon class="zj-icon" /></template>
                {{ t(gear ? 'fantasy.warehouse.addGear' : 'fantasy.warehouse.addPet') }}
            </Button>
        </template>
    </PageHeading>
    <p v-if="warning" role="alert">
        {{ warning }} <Button size="sm" @click="emit('refresh')">{{ t('common.retry') }}</Button>
    </p>
    <SurfacePanel v-else as="section" class="fantasy-panel vault" :aria-label="t('fantasy.stock.title')">
        <div class="filters">
            <SegmentedControl v-model="state" :label="t('fantasy.warehouse.state')" :options="filters" />
            <SearchField
                v-model="query"
                :label="t('fantasy.warehouse.search')"
                :placeholder="t('fantasy.warehouse.search')"
            />
            <SelectField v-if="gear" v-model="slot" :label="t('fantasy.warehouse.part')" :options="slots" truncate />
        </div>
        <div ref="grid" class="grid" :class="{ pets: !gear }">
            <div v-if="!visible.length && !loading" class="empty">
                <PackageIcon class="zj-icon" />
                <span>{{
                    t(
                        active
                            ? 'fantasy.warehouse.empty'
                            : gear
                              ? 'fantasy.warehouse.emptyGear'
                              : 'fantasy.warehouse.emptyPets',
                    )
                }}</span>
                <Button v-if="active" size="sm" @click="reset">{{ t('fantasy.warehouse.clear') }}</Button>
            </div>
            <HoverFlyout v-for="row in visible" :key="row.key" variant="detail" enabled>
                <template #default="{ triggerAttrs }">
                    <button
                        v-bind="triggerAttrs"
                        type="button"
                        class="piece"
                        :class="row.status"
                        aria-haspopup="dialog"
                        :aria-label="[row.asset.name, meta(row)].join(' · ')"
                        @click="open(row)"
                    >
                        <span class="art">
                            <CharacterIcon
                                :src="assetIcon(row.group, row.asset)"
                                :fallback="Array.from(row.asset.name)[0]"
                                width="54"
                                height="54"
                            />
                        </span>
                        <span class="badge">{{ statuses[row.status] }}</span>
                    </button>
                </template>
                <template #content>
                    <CharacterHistoryAsset :asset="row.asset" :group="row.group" compact />
                    <div class="meta" :class="row.status">{{ meta(row) }}</div>
                </template>
            </HoverFlyout>
        </div>
        <footer>
            <span role="status">{{ t('fantasy.warehouse.count', { n: filtered.length }) }}</span>
            <Pagination
                v-if="pages > 1"
                v-model="page"
                :page-count="pages"
                size="sm"
                :label="t('fantasy.warehouse.pages')"
                v-bind="paginationLabels"
            />
        </footer>
    </SurfacePanel>
    <WarehouseEditor
        v-if="editing"
        :group="editing.group"
        :slot="slot"
        :current="editing.current"
        :store="store"
        :engine="engine"
        @close="editing = undefined"
        @refresh="emit('refresh')"
        @changed="changed"
        @sell="sell"
    />
    <Dialog
        v-if="detail"
        :open="true"
        :title="detail.asset.name"
        :description="meta(detail)"
        :dismissible="!busy"
        @update:open="detail = undefined"
    >
        <CharacterHistoryAsset :asset="detail.asset" :group="detail.group" compact />
        <template #footer>
            <div class="actions">
                <span role="alert">{{ error }}</span>
                <Button v-if="detail.sale" @click="inspect(detail.sale)">{{ t('fantasy.biz.detail') }}</Button>
                <Button
                    v-else-if="detail.profile && (!gear || detail.asset.slot)"
                    variant="primary"
                    :loading="busy"
                    @click="putBack(detail)"
                >
                    {{ t(gear ? 'fantasy.warehouse.return' : 'fantasy.warehouse.returnPet') }}
                </Button>
            </div>
        </template>
    </Dialog>
</template>

<style scoped>
.add-asset {
    min-inline-size: 7rem;
}
.vault {
    --zj-panel-padding: 16px 18px 12px;
    flex: 1;
    min-block-size: 0;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
    gap: 14px;
}
.filters,
.actions {
    display: flex;
    gap: 10px;
    align-items: center;
    flex-wrap: wrap;
}
.filters {
    padding-bottom: 14px;
    border-bottom: 1px solid var(--zj-border);
}
.filters .search-field {
    width: clamp(165px, 23cqi, 250px);
    margin-inline-start: auto;
}
.filters :deep(.zj-field) {
    width: 128px;
}
.filters :deep(.zj-field-label) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
}
.grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(82px, 1fr));
    grid-auto-rows: 96px;
    gap: 6px;
    align-content: start;
    overflow: auto;
    position: relative;
}
.piece {
    --tone: var(--zj-muted);
    border: 1px solid transparent;
    background: transparent;
    border-radius: var(--zj-radius);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    font: inherit;
    color: inherit;
    cursor: pointer;
    padding: 4px;
    min-width: 0;
    transition:
        background var(--zj-motion-fast),
        border-color var(--zj-motion-fast);
}
.piece:hover,
.piece:focus-visible {
    border-color: color-mix(in srgb, var(--zj-focus) 45%, transparent);
    background: var(--zj-row-hover);
    outline-offset: -2px;
}
.art {
    display: grid;
    place-items: center;
    font-size: var(--zj-text-heading);
    width: 56px;
    height: 56px;
    background: radial-gradient(ellipse at 50% 75%, var(--mh-tool-highlight), transparent 72%);
}
.art :deep(img) {
    object-fit: contain;
}
.pets .art :deep(img) {
    border-radius: var(--zj-radius);
}
.worn {
    --tone: var(--zj-status-success-ink);
}
.sold {
    --tone: var(--zj-status-warning-ink);
}
.badge {
    color: var(--tone);
    font-size: var(--zj-text-caption);
    line-height: 18px;
    padding-inline: 8px;
    border-radius: 99px;
    background: color-mix(in srgb, var(--tone) 10%, transparent);
}
.meta {
    font-size: var(--zj-text-caption);
    border-top: 1px solid var(--zj-border);
    margin-top: 10px;
    padding-top: 10px;
    color: var(--tone, var(--zj-muted));
    overflow-wrap: anywhere;
}
.pets :deep(.detail-flyout) {
    inline-size: min(31rem, calc(100vw - 16px));
    max-block-size: calc(100dvh - 16px);
}
.grid :deep(.history-asset) {
    font-size: var(--zj-text-control);
    overflow-wrap: anywhere;
}
.empty {
    position: absolute;
    inset: 0;
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 10px;
    color: var(--zj-muted);
    font-size: var(--zj-text-control);
}
.empty .zj-icon {
    width: 42px;
    height: 42px;
    opacity: 0.6;
}
footer {
    --zj-pagination-align: center;
    display: grid;
    grid-template-columns: 1fr minmax(320px, 2fr) 1fr;
    align-items: center;
    min-height: 38px;
    border-top: 1px solid var(--zj-border);
    padding-top: 10px;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
}
.actions {
    justify-content: flex-end;
}
.actions span {
    color: var(--zj-status-danger-ink);
}
</style>
