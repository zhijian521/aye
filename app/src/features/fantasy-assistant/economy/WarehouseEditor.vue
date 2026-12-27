<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import type { CharacterAsset, CharacterStore, WarehouseItem } from '../../../contracts/characters'
import type { OcrEngine } from '../../../contracts/ocr'
import { t } from '../../../localization'
import { Button, Checkbox, ConfirmDialog, Dialog, SelectField, SurfacePanel, TextField } from '../../../ui'
import { CheckIcon, TrashIcon } from '../../../ui/icons'
import CharacterAssetEditor from '../characters/CharacterAssetEditor.vue'
import CharacterImport from '../characters/CharacterImport.vue'
import { cleanAsset, editAsset, type AssetGroup } from '../characters/assets'
import { gearSlots } from '../characters/game-icons'
import type { AssetImport } from '../characters/ocr/asset-panels'

const props = defineProps<{
    group: AssetGroup
    current?: WarehouseItem
    slot: string
    engine?: OcrEngine
    store: CharacterStore
}>()
const emit = defineEmits<{ close: []; changed: []; sell: [item: WarehouseItem]; refresh: [] }>()
const gear = props.group === 'equipment'
const title = computed(() =>
    props.current
        ? t(gear ? 'fantasy.warehouse.editGear' : 'fantasy.warehouse.editPet')
        : t(gear ? 'fantasy.warehouse.addGear' : 'fantasy.warehouse.addPet'),
)
const parts = gearSlots.map(({ name, id }) => ({ label: name, value: id }))
const row = ref(editAsset(props.current?.asset, props.group))
if (gear && !row.value.slot) row.value.slot = props.slot || 'helmet'
const server = ref(props.current?.server ?? '')
const importer = ref<InstanceType<typeof CharacterImport>>()
const saving = ref(false)
const error = ref('')
const confirm = ref<'remove' | 'discard'>()
const paired = ref<CharacterAsset>()
const both = ref(false)
const primaryId = props.current?.id ?? crypto.randomUUID()
const extraId = crypto.randomUUID()
const formId = useId()
const signature = () => JSON.stringify([server.value, row.value, both.value])
const initial = signature()
const dirty = computed(() => signature() !== initial)
const blocked = computed(() => saving.value || !!importer.value?.busy)

function read({ asset, paired: extra }: AssetImport) {
    const swap = extra && extra.slot === row.value.slot
    row.value = editAsset(swap ? extra : asset, props.group)
    paired.value = swap ? asset : extra
    both.value = !!extra
    error.value = ''
}

function close() {
    if (saving.value) return
    if (dirty.value) confirm.value = 'discard'
    else emit('close')
}

function confirmed() {
    const removing = confirm.value === 'remove'
    confirm.value = undefined
    if (removing) void save(true)
    else emit('close')
}

async function save(remove = false) {
    if (blocked.value) return
    const item: WarehouseItem = {
        id: primaryId,
        group: props.group,
        revision: (props.current?.revision ?? 0) + 1,
        asset: { ...cleanAsset(row.value), assetId: props.current?.asset.assetId },
        server: server.value.trim(),
    }
    const items = [item]
    if (paired.value && both.value) items.push({ ...item, id: extraId, revision: 1, asset: paired.value })
    if (
        !remove &&
        items.some(
            ({ asset }) =>
                !asset.name ||
                (gear && !asset.slot) ||
                [...asset.details].length > 1000 ||
                (asset.skills?.length ?? 0) > 40,
        )
    ) {
        error.value = t('fantasy.warehouse.invalid')
        return
    }
    saving.value = true
    error.value = ''
    try {
        await props.store.changeWarehouse(remove && props.current ? [props.current] : items, remove)
        emit('changed')
    } catch (reason) {
        error.value = t(
            reason === 'revision-conflict'
                ? 'fantasy.warehouse.conflict'
                : reason === 'invalid-input'
                  ? 'fantasy.warehouse.invalid'
                  : 'fantasy.warehouse.failed',
        )
        if (reason === 'revision-conflict') emit('refresh')
    } finally {
        saving.value = false
    }
}
</script>

<template>
    <Dialog
        :open="true"
        :title="title"
        size="lg"
        class="warehouse-editor asset-editor"
        :dismissible="!saving"
        @update:open="close"
    >
        <form :id="formId" class="asset-columns" @submit.prevent="save()">
            <div class="capture-column">
                <div class="fields">
                    <SelectField
                        v-if="gear"
                        v-model="row.slot"
                        :disabled="saving"
                        :options="parts"
                        :label="t('fantasy.warehouse.part')"
                        truncate
                    />
                    <TextField
                        v-model="server"
                        maxlength="60"
                        :disabled="saving"
                        :label="t('fantasy.warehouse.server')"
                        :placeholder="t('fantasy.warehouse.optional')"
                    />
                </div>
                <CharacterImport
                    ref="importer"
                    :engine="engine"
                    :asset-only="group"
                    :asset-draft="row"
                    :disabled="saving || !!confirm"
                    @asset="read"
                />
                <Checkbox
                    v-if="paired"
                    v-model="both"
                    :disabled="saving"
                    :label="t('fantasy.warehouse.both', { name: paired.name })"
                />
            </div>
            <SurfacePanel variant="glass" class="draft-card asset-panel">
                <CharacterAssetEditor :row="row" :group="group" :n="1" :disabled="saving" :occupied="[]" standalone />
            </SurfacePanel>
        </form>
        <template #footer>
            <div class="editor-actions">
                <template v-if="current">
                    <Button size="sm" variant="ghost" class="remove" :disabled="blocked" @click="confirm = 'remove'">
                        <template #icon><TrashIcon class="zj-icon" /></template>{{ t('fantasy.warehouse.remove') }}
                    </Button>
                    <Button v-if="!dirty" size="sm" :disabled="blocked" @click="emit('sell', current)">{{
                        t('fantasy.stock.sell')
                    }}</Button>
                </template>
                <span class="feedback" role="alert">{{ error }}</span>
                <Button size="sm" :disabled="saving" @click="close">{{ t('common.cancel') }}</Button>
                <Button
                    variant="primary"
                    type="submit"
                    :form="formId"
                    size="sm"
                    :loading="saving"
                    :disabled="blocked || !row.name.trim() || (!!current && !dirty)"
                >
                    <template #icon><CheckIcon class="zj-icon" /></template
                    >{{ t(current ? 'common.save' : 'fantasy.warehouse.save') }}
                </Button>
            </div>
        </template>
    </Dialog>
    <ConfirmDialog
        v-if="confirm"
        :open="true"
        :title="t(confirm === 'remove' ? 'fantasy.warehouse.remove' : 'fantasy.warehouse.drop')"
        :description="
            confirm === 'remove'
                ? t('fantasy.warehouse.confirm', { name: current?.asset.name ?? '' })
                : t('fantasy.warehouse.discard')
        "
        :confirm-label="t(confirm === 'remove' ? 'fantasy.warehouse.remove' : 'fantasy.warehouse.drop')"
        :cancel-label="t('common.cancel')"
        :close-label="t('common.closeDialog')"
        @update:open="confirm = undefined"
        @confirm="confirmed"
    />
</template>

<style src="../characters/asset-editor.css" scoped></style>
<style scoped>
.fields {
    display: flex;
    align-items: end;
    gap: 12px;
}
.fields > * {
    flex: 1;
    min-width: 0;
}
.editor-actions {
    display: flex;
    align-items: center;
    gap: 9px;
    width: 100%;
}
.feedback {
    margin-inline-start: auto;
    font-size: var(--zj-text-caption);
}
.remove,
.feedback {
    color: var(--zj-status-danger-ink);
}
</style>
