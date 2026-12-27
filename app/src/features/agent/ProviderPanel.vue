<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'

import {
    providerError,
    reasoningEfforts,
    type AgentAccount,
    type AgentProvider,
    type ProviderAction,
    type ProviderCatalog,
    type ModelSettings,
    type PortableProvider,
    type ProviderCloudApi,
    type ProviderDraft,
    type ProviderError,
    type SavedProvider,
    type Service,
} from '../../contracts/agent-provider'
import { activeLocale, formatDateTime, t } from '../../localization'
import {
    Button,
    Checkbox,
    ConfirmDialog,
    Dialog,
    IconButton,
    InlineNotice,
    PageHeading,
    SearchField,
    SectionHeader,
    SelectField,
    StatusBadge,
    SurfacePanel,
    Switch,
    TextField,
    ZhijianIcons,
    vTooltip,
} from '../../ui'
import { efforts, modelSettings, normalizeBase, validModels, validContextWindow } from './provider-settings'
import ProviderCloudDialog from './ProviderCloudDialog.vue'

const props = defineProps<{
    provider: AgentProvider
    cloud?: ProviderCloudApi
    visible: boolean
    account: AgentAccount | null
    session: number
    hasChat: boolean
}>()
const emit = defineEmits<{
    target: [id: string, provider: SavedProvider | null, dirty: boolean, catalog?: ProviderCatalog]
}>()
const empty = () => ({ name: '', baseUrl: '' })
type ModelRow = { rowId: number; model: string; effort?: ModelSettings['effort']; context: string }
const maxModels = 41
let nextRowId = 0
const newRow = (model = '', settings: ModelSettings = {}): ModelRow => ({
    rowId: ++nextRowId,
    model,
    effort: settings.effort,
    context: String(settings.contextWindow ?? ''),
})
const rowsFor = (item?: PortableProvider) =>
    item ? [item.model, ...(item.models ?? [])].map((id) => newRow(id, modelSettings(item, id))) : []
const rows = ref<ModelRow[]>([])
const preferredId = ref<number>()
const preferred = computed(() => rows.value.find((row) => row.rowId === preferredId.value) ?? rows.value[0])
const secret = ref('')
const copied = ref(false)
const selectedModels = ref(new Set<string>())
const form = ref(empty())
const catalog = ref<ProviderCatalog>()
const services = computed(() => catalog.value?.services ?? [])
const active = computed(() => catalog.value?.provider ?? null)
const pendingActiveId = ref<string | null>()
const activeId = computed(() => pendingActiveId.value ?? active.value?.id ?? '')
const editId = computed(() => catalog.value?.editId ?? '')
const serviceId = ref('')
const editing = ref(true)
const modelIds = computed(() => rows.value.map((row) => row.model.trim()))
const invalidModels = computed(
    () => !validModels(modelIds.value) || new Set(modelIds.value).size !== modelIds.value.length,
)
const contextValue = (row: ModelRow) => (row.context.trim() ? Number(row.context) : undefined)
const invalidContext = computed(() => rows.value.some((row) => !validContextWindow(contextValue(row))))
const invalidSecret = computed(() => !!secret.value && !/^[!-~]{1,4096}$/.test(secret.value.trim()))
const keyId = ref('')
const service = computed(() => services.value.find((item) => item.id === serviceId.value))
const key = computed(() => service.value?.keys.find((item) => item.id === keyId.value))
const selection = computed(() =>
    service.value ? { id: service.value.id, version: service.value.version, keyId: keyId.value } : null,
)
const keyManager = ref<{ serviceId: string; keyId: string }>()
const managedService = computed(() => services.value.find((item) => item.id === keyManager.value?.serviceId))
const managedKey = computed(() => managedService.value?.keys.find((item) => item.id === keyManager.value?.keyId))
const managedKeyIsDefault = computed(
    () =>
        !!managedKey.value &&
        active.value?.id === managedService.value?.id &&
        active.value?.credentialId === managedKey.value.id,
)
const pending = ref<{ baseUrl: string; id: string }>()
const busy = ref<'open' | 'copy' | 'test' | 'models' | 'save' | 'manage'>()
const error = ref<ProviderError>()
const models = ref<string[]>([])
const latency = ref<number>()
const modelDialog = ref(false)
const query = ref('')
const modelSearch = useTemplateRef<InstanceType<typeof SearchField>>('modelSearch')
const cloudOpen = ref(false)
const panel = useTemplateRef<HTMLElement>('panel')
const fields = useTemplateRef<HTMLElement[]>('fields')
const modelRows = useTemplateRef<HTMLElement[]>('modelRows')
const addButton = useTemplateRef<InstanceType<typeof Button>[]>('addButton')
const deleteTarget = ref<Service>()
const confirming = ref<'delete' | 'deleteKey' | 'address'>()
let generation = 0
let visibilityVersion = 0

const baseUrl = computed(() => normalizeBase(form.value.baseUrl))
const credentialId = computed(() => {
    if (pending.value?.baseUrl === baseUrl.value) return pending.value.id
    if (service.value?.baseUrl === baseUrl.value && key.value?.enabled) return key.value.id
    return ''
})
const addressChanged = computed(() => !!service.value && baseUrl.value !== service.value.baseUrl)
const dirty = computed(() => {
    const saved = service.value
    const original = saved ? [saved.model, ...(saved.models ?? [])] : []
    return (
        !!secret.value ||
        !!pending.value ||
        form.value.name !== (saved?.name ?? '') ||
        (baseUrl.value || form.value.baseUrl) !== (saved?.baseUrl ?? '') ||
        rows.value.length !== original.length ||
        preferred.value !== rows.value[0] ||
        rows.value.some((row, index) => {
            const id = original[index]
            const settings = saved && id ? modelSettings(saved, id) : {}
            return (
                row.model !== id ||
                row.effort !== settings.effort ||
                row.context !== String(settings.contextWindow ?? '')
            )
        })
    )
})
const locked = computed(() => !!busy.value)
const canConnect = computed(
    () =>
        !locked.value &&
        !!(baseUrl.value && form.value.name.trim()) &&
        !invalidSecret.value &&
        !!(secret.value.trim() || credentialId.value),
)
const ready = computed(() => canConnect.value && !!rows.value.length && !invalidModels.value && !invalidContext.value)
const canManage = computed(() => !busy.value && !dirty.value)
const invalidUrl = computed(() => !!form.value.baseUrl.trim() && !baseUrl.value)
const storedKey = computed(() => !!credentialId.value && !secret.value)
const canCopy = computed(() => !locked.value && !invalidSecret.value && !!(secret.value.trim() || credentialId.value))
const keyOptions = computed(() =>
    (managedService.value?.keys ?? []).map((item) => ({
        value: item.id,
        label: [
            item.alias,
            !item.enabled ? t('agent.disabled') : '',
            item.id === managedService.value?.credentialId ? t('agent.default') : '',
        ]
            .filter(Boolean)
            .join(' · '),
    })),
)
const effortOptions = computed(() => efforts.map((value) => ({ value, label: t(`agent.effort.${value}`) })))
const addedModels = computed(() => new Set(modelIds.value.filter((id) => validModels([id]))))
const modelOptions = computed(() => [...new Set([...models.value, ...addedModels.value])])
const matchingModels = computed(() => {
    const search = query.value.trim().toLowerCase()
    return modelOptions.value.filter((id) => id.toLowerCase().includes(search))
})
const modelSlots = computed(() => maxModels - rows.value.length)
const tested = computed(() => {
    if (!managedKey.value?.testedAt) return ''
    const status =
        managedKey.value.latency === null
            ? t('agent.testFailed')
            : t('agent.connected', { ms: managedKey.value.latency })
    return [formatDateTime(new Date(managedKey.value.testedAt).toISOString()), status].join(' · ')
})
watch(
    [catalog, dirty, busy],
    () => {
        emit('target', editId.value, active.value, dirty.value || !!busy.value, catalog.value)
    },
    { immediate: true },
)
watch(
    [form, rows, secret, preferredId],
    () => {
        copied.value = false
        latency.value = undefined
        if (error.value !== 'stale') error.value = undefined
    },
    { deep: true, flush: 'sync' },
)
watch([baseUrl, credentialId], closeModelDialog)
watch(
    () => props.visible,
    (visible) => {
        ++visibilityVersion
        if (visible) return
        secret.value = ''
        pending.value = undefined
        closeModelDialog()
        cloudOpen.value = false
        keyManager.value = undefined
        confirming.value = undefined
        deleteTarget.value = undefined
    },
)

function closeModelDialog() {
    modelDialog.value = false
    models.value = []
    selectedModels.value.clear()
}

function addSelectedModels() {
    rows.value.push(
        ...models.value
            .filter((id) => selectedModels.value.has(id) && !addedModels.value.has(id))
            .slice(0, modelSlots.value)
            .map((id) => newRow(id)),
    )
    closeModelDialog()
}

async function addRow() {
    if (!modelSlots.value) return
    rows.value.push(newRow())
    await nextTick()
    modelRows.value?.at(-1)?.querySelector('input')?.focus()
}

async function removeRow(index: number) {
    rows.value.splice(index, 1)
    await nextTick()
    const next = modelRows.value?.[Math.min(index, rows.value.length - 1)]?.querySelector('input')
    if (next) next.focus()
    else addButton.value?.[0]?.$el.focus()
}

function choose(item?: Service, selectedKey?: string) {
    editing.value = true
    serviceId.value = item?.id ?? ''
    preferredId.value = undefined
    rows.value = rowsFor(item)
    secret.value = ''
    copied.value = false
    keyId.value = selectedKey ?? usableKey(item)?.id ?? ''
    pending.value = undefined
    latency.value = undefined
    closeModelDialog()
    error.value = undefined
    form.value = item ? { name: item.name, baseUrl: item.baseUrl } : empty()
}

function restore(id = active.value?.id, selectedKey?: string) {
    const item =
        services.value.find((item) => item.id === id) ??
        services.value.find((item) => item.id === active.value?.id) ??
        services.value[0]
    choose(item, item?.keys.some((k) => k.id === selectedKey) ? selectedKey : undefined)
}

async function focusCardAction() {
    await nextTick()
    if (props.visible) panel.value?.querySelector<HTMLElement>('[data-selected="true"] [data-edit-provider]')?.focus()
}

function openEditor(item: Service) {
    choose(item)
    void focusField(0)
}

function restoredCloud(updated: ProviderCatalog) {
    if (updated.editId !== editId.value) return
    catalog.value = updated
    restore()
    editing.value = false
    cloudOpen.value = false
    void focusCardAction()
}

async function focusField(index: number) {
    await nextTick()
    fields.value?.[0]?.querySelectorAll('input')[index]?.focus()
}

function close() {
    ++generation
    if (editId.value) void props.provider.close(editId.value).catch(() => {})
    catalog.value = undefined
    confirming.value = undefined
    deleteTarget.value = undefined
    cloudOpen.value = false
    closeModelDialog()
    keyManager.value = undefined
}

async function load() {
    close()
    const current = generation
    choose()
    busy.value = 'open'
    try {
        const opened = await props.provider.open(props.account)
        if (current !== generation) {
            await props.provider.close(opened.editId)
            return
        }
        catalog.value = opened
        restore()
        if (services.value.length) editing.value = false
    } catch (reason) {
        if (current === generation) error.value = providerError(reason)
    } finally {
        if (current === generation) busy.value = undefined
    }
}
watch([() => props.session, () => props.account?.origin, () => props.account?.userId], load, { immediate: true })
onBeforeUnmount(close)

async function manage(action: ProviderAction, item: Service, selectedKey?: string) {
    if (!canManage.value) return
    const selected = { id: item.id, version: item.version, keyId: selectedKey ?? usableKey(item)?.id ?? '' }
    const current = generation
    busy.value = 'manage'
    error.value = undefined
    if (action === 'default') pendingActiveId.value = item.id
    if (action === 'toggle') pendingActiveId.value = active.value?.id === item.id ? '' : item.id
    try {
        const updated = await props.provider.manage(editId.value, selected, action)
        if (current !== generation) return
        catalog.value = updated
        pendingActiveId.value = undefined
        if (action === 'default') {
            if (!keyManager.value) {
                restore(item.id, selectedKey)
                editing.value = false
                void focusCardAction()
            }
        } else if (action === 'delete' || action === 'toggle') {
            restore(action === 'toggle' && updated.provider?.id === item.id ? undefined : item.id)
            editing.value = !updated.services.length
            void focusCardAction()
        } else if (selectedKey && (action === 'toggleKey' || action === 'deleteKey')) {
            const updatedService = updated.services.find((entry) => entry.id === item.id)
            if (
                keyManager.value?.serviceId === item.id &&
                !updatedService?.keys.some((entry) => entry.id === selectedKey)
            ) {
                keyManager.value.keyId = updatedService?.credentialId || updatedService?.keys[0]?.id || ''
            }
            if (
                serviceId.value === item.id &&
                keyId.value === selectedKey &&
                !updatedService?.keys.some((entry) => entry.id === selectedKey)
            ) {
                const wasEditing = editing.value
                restore(item.id)
                editing.value = wasEditing
            }
        }
    } catch (reason) {
        pendingActiveId.value = undefined
        if (current === generation) error.value = providerError(reason)
    } finally {
        if (current === generation) busy.value = undefined
    }
}

function usableKey(item?: Service) {
    return (
        item?.keys.find((key) => key.enabled && key.id === item.credentialId) ?? item?.keys.find((key) => key.enabled)
    )
}

function switchProvider(item: Service) {
    if (item.id === active.value?.id) void manage('toggle', item)
    else {
        const credential = usableKey(item)
        if (credential) void manage('default', item, credential.id)
    }
}

function openDelete(item: Service) {
    deleteTarget.value = item
    confirming.value = 'delete'
}

function openKeys(item: Service) {
    error.value = undefined
    keyManager.value = { serviceId: item.id, keyId: keyId.value || usableKey(item)?.id || item.keys[0]?.id || '' }
}

function editKey(id: string) {
    const item = managedService.value
    if (!item) return
    keyManager.value = undefined
    choose(item, id)
    void focusField(2)
}

function confirm() {
    const action = confirming.value
    confirming.value = undefined
    if (action === 'address') void run('save')
    else if (action === 'delete' && deleteTarget.value) void manage(action, deleteTarget.value)
    else if (action === 'deleteKey' && managedService.value && managedKey.value) {
        void manage(action, managedService.value, managedKey.value.id)
    }
    deleteTarget.value = undefined
}

function credentialAlias() {
    if (key.value) return key.value.alias
    const used = new Set(service.value?.keys.map((item) => item.alias))
    if (!used.has('API Key')) return 'API Key'
    let index = 2
    while (used.has('API Key ' + index)) ++index
    return 'API Key ' + index
}

async function copyKey() {
    if (!props.visible || !canCopy.value || !editId.value) return
    const current = generation
    busy.value = 'copy'
    error.value = undefined
    try {
        if (secret.value) await navigator.clipboard.writeText(secret.value.trim())
        else await props.provider.copyKey(editId.value, credentialId.value, selection.value)
        if (current === generation && props.visible) copied.value = true
    } catch {
        if (current === generation && props.visible) error.value = 'clipboard'
    } finally {
        if (current === generation) busy.value = undefined
    }
}

function draftFor(action: 'test' | 'models' | 'save'): ProviderDraft {
    const draft: ProviderDraft = {
        name: form.value.name.trim(),
        baseUrl: baseUrl.value,
        model: '',
        alias: credentialAlias(),
    }
    if (action === 'models') return draft
    const first = preferred.value
    const additional = rows.value.filter((row) => row !== first)
    draft.model = first.model.trim()
    draft.effort = first.effort
    draft.contextWindow = contextValue(first)
    if (additional.length) {
        draft.models = additional.map((row) => row.model.trim())
        draft.modelSettings = Object.fromEntries(
            additional.map((row) => [
                row.model.trim(),
                {
                    effort: row.effort,
                    contextWindow: contextValue(row),
                },
            ]),
        )
    }
    return draft
}

async function run(action: 'test' | 'models' | 'save') {
    if (!editId.value || !props.visible || busy.value) return
    if (action === 'models' ? !canConnect.value : !ready.value) return
    const current = generation
    const id = editId.value
    const selected = selection.value
    const draft = draftFor(action)
    let credential = credentialId.value
    const visibility = visibilityVersion
    busy.value = action
    error.value = undefined
    try {
        if (secret.value) {
            const entered = await props.provider.enter(
                id,
                draft,
                activeLocale.value === 'en-US',
                selected,
                secret.value.trim(),
            )
            if (current !== generation || visibility !== visibilityVersion || !props.visible || !entered) return
            credential = entered
            pending.value = { id: entered, baseUrl: draft.baseUrl }
            secret.value = ''
        }
        if (action === 'models') {
            models.value = []
            const list = await props.provider.models(id, draft, credential, selected)
            if (
                current === generation &&
                visibility === visibilityVersion &&
                props.visible &&
                credential === credentialId.value
            ) {
                models.value = [...new Set(list)].filter((id) => validModels([id]))
                selectedModels.value.clear()
                query.value = ''
                modelDialog.value = true
                await nextTick()
                if (modelDialog.value) modelSearch.value?.$el.querySelector('input')?.focus()
            }
        } else if (action === 'test') {
            latency.value = undefined
            const elapsed = await props.provider.test(id, draft, credential, selected)
            if (current === generation) latency.value = elapsed
        } else {
            const result = await props.provider.save(id, draft, credential, selected)
            if (current !== generation) return
            catalog.value = result.catalog
            restore(result.id, result.credentialId)
            editing.value = false
            void focusCardAction()
        }
    } catch (reason) {
        if (current === generation) error.value = providerError(reason)
    } finally {
        if (current === generation) {
            if (action === 'test' && key.value && !dirty.value) {
                key.value.testedAt = Date.now()
                key.value.latency = latency.value ?? null
            }
            busy.value = undefined
        }
    }
}

function chooseAndFocus() {
    choose()
    focusField(0)
}
</script>

<template>
    <section ref="panel" class="agent-provider" :aria-label="t('agent.services')">
        <PageHeading class="provider-heading" :title="t('agent.services')">
            <template v-if="editId && (services.length || cloud)" #actions>
                <Button v-if="cloud" size="sm" variant="ghost" :disabled="!!busy || dirty" @click="cloudOpen = true">{{
                    t('agent.cloud.title')
                }}</Button>
                <Button v-if="services.length" size="sm" :disabled="!!busy || dirty" @click="chooseAndFocus">
                    <template #icon><ZhijianIcons.PlusIcon class="zj-icon" /></template>{{ t('agent.addProvider') }}
                </Button>
            </template>
        </PageHeading>
        <p v-if="busy === 'open'" role="status">{{ t('agent.loading') }}</p>
        <template v-if="editId">
            <p v-if="services.length">{{ t('agent.routes.providerHint') }}</p>
            <p v-if="!account && !services.length">{{ t('agent.guestScope') }}</p>
            <div v-if="services.length && !active" role="status">
                <p>{{ t('agent.noDefault') }}</p>
            </div>
            <SurfacePanel
                v-for="item in serviceId || !editing ? services : [...services, null]"
                :key="item?.id ?? 'new'"
                as="article"
                variant="raised"
                class="provider-card"
                :aria-label="item?.name ?? t('agent.newService')"
                :data-selected="!!item && item.id === serviceId"
            >
                <SectionHeader as="h3" :title="item?.name ?? t('agent.newService')" :description="item?.baseUrl">
                    <template v-if="item && item.id === activeId" #badge>
                        <StatusBadge dot tone="success">{{ t('agent.inUse') }}</StatusBadge>
                    </template>
                    <template v-if="item" #actions>
                        <Switch
                            hide-label
                            :label="t('agent.providerSwitch', { name: item.name })"
                            :model-value="item.id === activeId"
                            :disabled="!canManage || (item.id !== activeId && !usableKey(item))"
                            @update:model-value="switchProvider(item)"
                        />
                        <IconButton
                            size="sm"
                            :disabled="!canManage"
                            data-edit-provider
                            :icon="editing && serviceId === item.id ? ZhijianIcons.CloseIcon : ZhijianIcons.PencilIcon"
                            :label="t(editing && serviceId === item.id ? 'agent.closeEditor' : 'common.edit')"
                            v-tooltip="t(editing && serviceId === item.id ? 'agent.closeEditor' : 'common.edit')"
                            :aria-expanded="editing && serviceId === item.id"
                            @click="editing && serviceId === item.id ? (editing = false) : openEditor(item)"
                        />
                        <IconButton
                            size="sm"
                            :disabled="!canManage"
                            :icon="ZhijianIcons.TrashIcon"
                            :label="t('agent.delete')"
                            v-tooltip="t('agent.delete')"
                            @click="openDelete(item)"
                        />
                    </template>
                </SectionHeader>
                <ul
                    v-if="item && (!editing || serviceId !== item.id)"
                    class="model-tags"
                    :aria-label="t('agent.providerModels')"
                >
                    <li v-for="(model, index) in [item.model, ...(item.models ?? [])]" :key="model">
                        <StatusBadge :tone="index === 0 ? 'success' : 'neutral'" :title="model"
                            >{{ model }}{{ index === 0 ? ' · ' + t('agent.default') : '' }}</StatusBadge
                        >
                    </li>
                </ul>
                <template v-if="editing && (item?.id ?? '') === serviceId">
                    <div ref="fields" class="fields">
                        <TextField
                            v-model="form.name"
                            :disabled="locked"
                            :label="t('agent.serviceName')"
                            maxlength="80"
                            autocomplete="off"
                        />
                        <TextField
                            v-model="form.baseUrl"
                            :disabled="locked"
                            :label="t('agent.baseUrl')"
                            maxlength="2048"
                            type="url"
                            :error="invalidUrl ? t('agent.provider.invalidUrl') : undefined"
                            placeholder="https://api.openai.com/v1"
                            autocomplete="off"
                            spellcheck="false"
                        />
                        <div class="credential-field">
                            <TextField
                                v-model="secret"
                                :disabled="locked"
                                :label="t('agent.apiKey')"
                                type="password"
                                maxlength="4096"
                                autocomplete="new-password"
                                spellcheck="false"
                                :placeholder="storedKey ? '••••••••••••' : undefined"
                                :description="addressChanged && !secret && !storedKey ? t('agent.rebind') : undefined"
                                :error="invalidSecret ? t('agent.provider.invalidKey') : undefined"
                            />
                            <IconButton
                                size="sm"
                                :icon="ZhijianIcons.RestoreWindowIcon"
                                :label="t('agent.copyKey')"
                                v-tooltip="t('agent.copyKey')"
                                :disabled="!canCopy && busy !== 'copy'"
                                :loading="busy === 'copy'"
                                @click="copyKey"
                            />
                        </div>
                    </div>
                    <p v-if="copied" role="status">{{ t('agent.keyCopied') }}</p>
                    <section class="model-editor" :aria-label="t('agent.providerModels')">
                        <SectionHeader as="h4" :title="t('agent.providerModels')">
                            <template #actions>
                                <Button ref="addButton" size="sm" :disabled="locked || !modelSlots" @click="addRow">{{
                                    t('agent.addModel')
                                }}</Button>
                                <Button
                                    size="sm"
                                    :loading="busy === 'models'"
                                    :disabled="!canConnect && busy !== 'models'"
                                    @click="run('models')"
                                    >{{ t('agent.fetchModels') }}</Button
                                >
                            </template>
                        </SectionHeader>
                        <p v-if="!rows.length">{{ t('agent.noConfiguredModels') }}</p>
                        <div v-for="(row, index) in rows" :key="row.rowId" ref="modelRows" class="model-row">
                            <TextField
                                v-model="row.model"
                                :disabled="locked"
                                :label="t('agent.modelId')"
                                maxlength="160"
                                spellcheck="false"
                                autocomplete="off"
                                :error="
                                    row.model.trim() &&
                                    (!validModels([row.model]) ||
                                        modelIds.filter((id) => id === row.model.trim()).length > 1)
                                        ? t('agent.modelIdProblem')
                                        : undefined
                                "
                            />
                            <SelectField
                                :label="t('agent.effort')"
                                :options="effortOptions"
                                :disabled="locked"
                                :model-value="row.effort ?? 'auto'"
                                @update:model-value="
                                    (value) => (row.effort = reasoningEfforts.find((effort) => effort === value))
                                "
                            />
                            <TextField
                                v-model="row.context"
                                :label="t('agent.contextWindow')"
                                :disabled="locked"
                                maxlength="7"
                                inputmode="numeric"
                                :error="!validContextWindow(contextValue(row)) ? t('agent.invalidContext') : undefined"
                            />
                            <div class="model-actions">
                                <IconButton
                                    size="sm"
                                    :icon="ZhijianIcons.StarIcon"
                                    :label="t('agent.preferModel', { model: row.model.trim() || index + 1 })"
                                    v-tooltip="
                                        row === preferred
                                            ? t('agent.defaultModel')
                                            : t('agent.preferModel', { model: row.model.trim() || index + 1 })
                                    "
                                    :aria-pressed="row === preferred"
                                    :variant="row === preferred ? 'primary' : 'ghost'"
                                    :disabled="locked"
                                    @click="preferredId = row.rowId"
                                />
                                <IconButton
                                    size="sm"
                                    :icon="ZhijianIcons.TrashIcon"
                                    :label="t('agent.removeModel', { number: index + 1 })"
                                    :disabled="locked"
                                    @click="removeRow(index)"
                                />
                            </div>
                        </div>
                    </section>
                    <div class="actions">
                        <Button
                            v-if="service"
                            variant="ghost"
                            size="sm"
                            :disabled="!canManage"
                            @click="openKeys(service)"
                            >{{ t('agent.manageKeys') }}</Button
                        >
                        <Button
                            v-if="dirty || (services.length && (!service || !key))"
                            variant="ghost"
                            size="sm"
                            :disabled="!!busy"
                            @click="restore(serviceId, keyId)"
                            >{{ t('agent.revert') }}</Button
                        >
                        <Button
                            :loading="busy === 'test'"
                            :disabled="!ready && busy !== 'test'"
                            v-tooltip="baseUrl ? t('agent.testHint', { address: baseUrl + '/responses' }) : ''"
                            @click="run('test')"
                        >
                            {{ t(busy === 'test' ? 'agent.testing' : 'agent.test') }}
                        </Button>
                        <Button
                            v-if="dirty || !service || !key"
                            variant="primary"
                            :loading="busy === 'save'"
                            :disabled="!ready && busy !== 'save'"
                            @click="addressChanged ? (confirming = 'address') : run('save')"
                            >{{ t('agent.save') }}</Button
                        >
                    </div>
                    <p v-if="hasChat && (addressChanged || (pending && key))">{{ t('agent.chat.resetOnSave') }}</p>
                </template>
            </SurfacePanel>
        </template>
        <InlineNotice v-if="error && !managedService" role="alert" tone="warning">
            {{ t(`agent.provider.${error}`) }}
            <template v-if="!editId || error === 'stale'" #actions>
                <Button size="sm" @click="load">{{ t('agent.reload') }}</Button>
            </template>
        </InlineNotice>
        <InlineNotice v-else-if="!error && latency !== undefined" role="status" tone="success">{{
            t('agent.connected', { ms: latency })
        }}</InlineNotice>
        <Dialog
            :open="!!managedService"
            :title="t('agent.manageKeys')"
            :description="managedService?.name"
            :close-label="t('common.closeDialog')"
            @update:open="keyManager = undefined"
        >
            <div v-if="keyManager && managedService" class="key-manager">
                <SelectField
                    v-if="keyOptions.length"
                    v-model="keyManager.keyId"
                    :label="t('agent.key')"
                    :options="keyOptions"
                    :disabled="!!busy"
                    truncate
                />
                <div class="key-row">
                    <Button size="sm" :disabled="!canManage" @click="editKey('')">{{ t('agent.newKey') }}</Button>
                    <template v-if="managedKey">
                        <p v-if="tested">{{ t('agent.lastTest') }} · {{ tested }}</p>
                        <Button
                            size="sm"
                            :disabled="!canManage || !managedKey.enabled"
                            @click="editKey(managedKey.id)"
                            >{{ t('agent.editKey') }}</Button
                        >
                        <Button
                            v-if="!managedKeyIsDefault"
                            size="sm"
                            :disabled="!canManage || !managedKey.enabled"
                            @click="manage('default', managedService, managedKey.id)"
                            >{{ t('agent.setDefault') }}</Button
                        >
                        <Button
                            size="sm"
                            variant="ghost"
                            :disabled="!canManage"
                            @click="manage('toggleKey', managedService, managedKey.id)"
                            >{{ t(managedKey.enabled ? 'agent.disableKey' : 'agent.enableKey') }}</Button
                        >
                        <Button size="sm" variant="ghost" :disabled="!canManage" @click="confirming = 'deleteKey'">{{
                            t('agent.deleteKey')
                        }}</Button>
                    </template>
                </div>
                <InlineNotice v-if="error" role="alert" tone="warning">
                    {{ t(`agent.provider.${error}`) }}
                    <template v-if="error === 'stale'" #actions>
                        <Button size="sm" @click="load">{{ t('agent.reload') }}</Button>
                    </template>
                </InlineNotice>
            </div>
        </Dialog>
        <Dialog
            :open="modelDialog"
            :title="t('agent.selectModel')"
            :close-label="t('common.closeDialog')"
            @update:open="closeModelDialog"
        >
            <div class="model-picker">
                <p v-if="!modelOptions.length">{{ t('agent.noFetchedModels') }}</p>
                <template v-else>
                    <SearchField
                        ref="modelSearch"
                        v-model="query"
                        :label="t('agent.searchModels')"
                        :placeholder="t('agent.searchModels')"
                    />
                    <p v-if="!matchingModels.length" role="status">{{ t('agent.noMatchingModels') }}</p>
                    <ul v-else class="model-picker-list" :aria-label="t('agent.availableModels')">
                        <li v-for="model in matchingModels" :key="model">
                            <Checkbox
                                size="sm"
                                :label="model"
                                :model-value="addedModels.has(model) || selectedModels.has(model)"
                                :disabled="
                                    addedModels.has(model) ||
                                    (selectedModels.size >= modelSlots && !selectedModels.has(model))
                                "
                                @update:model-value="
                                    (checked) => (checked ? selectedModels.add(model) : selectedModels.delete(model))
                                "
                            />
                        </li>
                    </ul>
                </template>
            </div>
            <template #footer>
                <div class="model-picker-actions">
                    <Button variant="ghost" @click="closeModelDialog">{{ t('common.cancel') }}</Button>
                    <Button variant="primary" :disabled="!selectedModels.size" @click="addSelectedModels">{{
                        t('agent.addSelectedModels')
                    }}</Button>
                </div>
            </template>
        </Dialog>
        <ProviderCloudDialog
            v-if="cloud && cloudOpen"
            :api="cloud"
            :provider="provider"
            :edit-id="editId"
            @restored="restoredCloud"
            :services="services"
            @close="cloudOpen = false"
        />
        <ConfirmDialog
            v-if="confirming"
            :open="true"
            :title="t(`agent.${confirming}`)"
            :close-label="t('common.closeDialog')"
            :description="
                t(`agent.${confirming}Hint`, {
                    name:
                        confirming === 'deleteKey'
                            ? (managedKey?.alias ?? '')
                            : ((deleteTarget ?? service)?.name ?? ''),
                })
            "
            :confirm-label="t(confirming === 'address' ? 'agent.save' : 'common.confirmDelete')"
            :cancel-label="t('common.cancel')"
            @update:open="confirming = undefined"
            @confirm="confirm"
        />
    </section>
</template>

<style scoped>
.agent-provider {
    grid-column: 1 / -1;
    min-inline-size: 0;
    display: grid;
    gap: var(--zj-page-gap);
    overflow-wrap: anywhere;
}
.provider-heading :deep(.heading-copy) {
    flex-basis: max-content;
}
.provider-card {
    display: grid;
    gap: 12px;
    container-type: inline-size;
}
.key-row,
.actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
}
.model-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    list-style: none;
    margin: 0;
    padding: 0;
}
.model-tags li {
    min-inline-size: 0;
    max-inline-size: 100%;
}
.model-tags :deep(.status-badge) {
    white-space: normal;
    overflow-wrap: anywhere;
}
.model-editor {
    display: grid;
    gap: 10px;
    padding-block: 12px;
    border-block-start: 1px solid var(--zj-border);
}
.model-row {
    display: grid;
    grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr) minmax(0, 1fr) auto;
    align-items: start;
    gap: 8px;
}
.model-actions {
    display: flex;
    gap: 4px;
    margin-block-start: 21px;
}
.credential-field {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto auto auto;
    row-gap: 5px;
}
.credential-field > :deep(.zj-field) {
    grid-column: 1;
    grid-row: 1 / 4;
    grid-template-rows: subgrid;
}
.credential-field :deep(.zj-field-control) {
    padding-inline-end: calc(var(--zj-control-height-sm) + 6px);
}
.credential-field > .icon-button {
    grid-column: 1;
    grid-row: 2;
    align-self: center;
    justify-self: end;
    margin-inline-end: 3px;
}
@container (max-width: 30rem) {
    .model-row {
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }
    .model-actions {
        justify-self: end;
    }
}
.key-manager,
.model-picker {
    display: grid;
    gap: 10px;
}
.model-picker-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: end;
    gap: 8px;
}
.model-picker-list {
    list-style: none;
    padding: 0;
    margin: 0;
}
.model-picker-list :deep(.checkbox-field) {
    display: grid;
    padding: 6px;
}
p {
    margin: 0;
    color: var(--zj-heading-muted);
    font-size: var(--zj-text-caption, 12px);
    line-height: 1.6;
}
.fields {
    display: grid;
    align-items: start;
    gap: 12px;
    grid-template-columns: repeat(3, minmax(0, 1fr));
}
.actions {
    justify-content: flex-end;
}
.actions .is-ghost {
    margin-inline-end: auto;
}
</style>
