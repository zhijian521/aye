<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'

import type {
    AgentProvider,
    ProviderCatalog,
    CloudProvider,
    ProviderCloudApi,
    ProviderSnapshot,
    Service,
} from '../../contracts/agent-provider'
import { t } from '../../localization'
import PinField from '../../shared/PinField.vue'
import { Button, Dialog, InlineNotice } from '../../ui'
import { portableProvider, validProviderSnapshot } from './provider-settings'

const props = defineProps<{ api: ProviderCloudApi; provider: AgentProvider; editId: string; services: Service[] }>()
const emit = defineEmits<{ close: []; restored: [catalog: ProviderCatalog] }>()
const snapshot = ref<ProviderSnapshot>()
const busy = ref<'load' | 'save' | 'restore'>()
const feedback = ref<'failed' | 'saved' | 'conflict' | 'unlockFailed' | 'sealFailed'>()
const action = ref<'save' | 'restore'>()
const selected = ref<CloudProvider>()
const password = ref('')
const repeat = ref('')
const form = useTemplateRef<HTMLElement>('form')
const confirmPin = useTemplateRef<InstanceType<typeof PinField>>('confirmPin')
const mismatch = computed(
    () => repeat.value.length === 6 && password.value.length === 6 && password.value !== repeat.value,
)
function updatePassword(value: string) {
    password.value = value
    feedback.value = undefined
    if (value.length === 6 && !repeat.value) confirmPin.value?.focus()
}
const existing = computed(() =>
    props.services.filter((s) => s.name === selected.value?.name && s.baseUrl === selected.value.baseUrl),
)
const valid = computed(
    () =>
        (action.value === 'save' && !props.services.length) ||
        (/^\d{6}$/.test(password.value) && (action.value === 'restore' || repeat.value === password.value)),
)
const selection = (s: Service) => ({ id: s.id, version: s.version, keyId: s.credentialId })
function reset() {
    password.value = repeat.value = ''
    selected.value = undefined
    action.value = undefined
    feedback.value = undefined
}
async function prepare(item?: CloudProvider) {
    reset()
    selected.value = item
    action.value = item ? 'restore' : 'save'
    await nextTick()
    form.value?.querySelector('input')?.focus()
}
async function restore() {
    if (busy.value || !selected.value || !valid.value || existing.value.length > 1) return
    busy.value = 'restore'
    feedback.value = undefined
    try {
        const catalog = await props.provider.restore(props.editId, password.value, {
            draft: { ...portableProvider(selected.value), alias: 'cloud' },
            keyBundle: selected.value.keyBundle,
            target: existing.value[0] ? selection(existing.value[0]) : null,
        })
        if (mounted) emit('restored', catalog)
    } catch {
        if (mounted) feedback.value = 'unlockFailed'
    } finally {
        password.value = ''
        if (mounted) {
            busy.value = undefined
            await nextTick()
            form.value?.querySelector('input')?.focus()
        }
    }
}
let mounted = true

onMounted(load)
onBeforeUnmount(() => {
    mounted = false
    reset()
})

async function load() {
    if (busy.value) return
    busy.value = 'load'
    feedback.value = undefined
    snapshot.value = undefined
    try {
        const result = await props.api.load()
        if (!validProviderSnapshot(result)) throw new Error()
        if (mounted) snapshot.value = result
    } catch {
        if (mounted) feedback.value = 'failed'
    } finally {
        if (mounted) busy.value = undefined
    }
}

async function save() {
    if (busy.value || !snapshot.value || !valid.value) return
    busy.value = 'save'
    feedback.value = undefined
    try {
        const services = props.services
        const bundles = services.length
            ? await props.provider.seal(props.editId, password.value, services.map(selection))
            : []
        if (!mounted) return
        const local: ProviderSnapshot = {
            revision: snapshot.value.revision,
            providers: services.map((service, i) => ({ ...portableProvider(service), keyBundle: bundles[i] })),
        }
        if (bundles.length !== services.length || !validProviderSnapshot(local)) throw new Error()
        reset()
        const result = await props.api.save(local)
        if (!validProviderSnapshot(result.snapshot) || !['saved', 'conflict'].includes(result.status)) throw new Error()
        if (mounted) {
            if (
                result.status === 'saved' &&
                (result.snapshot.providers.length !== local.providers.length ||
                    local.providers.some((p, i) => result.snapshot.providers[i]?.keyBundle !== p.keyBundle))
            )
                throw new Error()
            snapshot.value = result.snapshot
            feedback.value = result.status
        }
    } catch {
        if (mounted) feedback.value = action.value ? 'sealFailed' : 'failed'
    } finally {
        if (mounted) busy.value = undefined
    }
}
</script>

<template>
    <Dialog
        :open="true"
        :title="t('agent.cloud.title')"
        size="sm"
        :close-label="t('common.closeDialog')"
        :dismissible="!busy || busy === 'load'"
        @update:open="emit('close')"
    >
        <div class="cloud-content">
            <p v-if="busy === 'load'" role="status">{{ t('agent.cloud.loading') }}</p>
            <div
                v-else-if="action"
                ref="form"
                class="cloud-content"
                @keydown.enter.prevent="action === 'restore' ? restore() : save()"
            >
                <template v-if="selected">
                    <div>
                        {{ selected.name }}
                        <p>{{ selected.baseUrl }} · {{ selected.model }}</p>
                    </div>
                    <p v-if="existing.length > 1" role="alert">{{ t('agent.cloud.ambiguous') }}</p>
                    <p v-else-if="existing.length">{{ t('agent.cloud.overwrite') }}</p>
                </template>
                <p v-else-if="!services.length">{{ t('agent.cloud.clearHint') }}</p>
                <p v-else>
                    {{
                        t(snapshot?.providers.length ? 'agent.cloud.replaceHint' : 'agent.cloud.uploadHint', {
                            count: services.length,
                        })
                    }}
                </p>
                <template v-if="selected || services.length">
                    <PinField
                        :model-value="password"
                        :disabled="!!busy"
                        :label="t('agent.cloud.password')"
                        @update:model-value="updatePassword"
                    />
                    <PinField
                        v-if="action === 'save'"
                        ref="confirmPin"
                        v-model="repeat"
                        :disabled="!!busy"
                        :label="t('agent.cloud.repeat')"
                    />
                    <p v-if="mismatch" role="alert">{{ t('agent.cloud.mismatch') }}</p>
                </template>
            </div>
            <template v-else-if="snapshot">
                <p v-if="!snapshot.providers.length">{{ t('agent.cloud.empty') }}</p>
                <ul v-else>
                    <li v-for="(provider, index) in snapshot.providers" :key="index">
                        <div>
                            {{ provider.name }}
                            <p>{{ provider.baseUrl }} · {{ provider.model }}</p>
                        </div>
                        <Button size="sm" :disabled="!!busy" @click="prepare(provider)">{{
                            t('agent.cloud.restore')
                        }}</Button>
                    </li>
                </ul>
                <p v-if="services.length > 30">{{ t('agent.cloud.limit') }}</p>
            </template>
            <InlineNotice
                v-if="feedback"
                :role="feedback === 'saved' ? 'status' : 'alert'"
                :tone="feedback === 'saved' ? 'success' : 'warning'"
            >
                {{ t(`agent.cloud.${feedback}`) }}
                <template v-if="!snapshot" #actions
                    ><Button size="sm" @click="load">{{ t('agent.reload') }}</Button></template
                >
            </InlineNotice>
        </div>
        <template #footer>
            <Button variant="ghost" :disabled="!!busy && busy !== 'load'" @click="action ? reset() : emit('close')">{{
                t('common.cancel')
            }}</Button>
            <Button
                v-if="action"
                variant="primary"
                :disabled="!valid || existing.length > 1"
                :loading="!!busy"
                @click="action === 'save' ? save() : restore()"
            >
                {{
                    t(
                        action === 'restore'
                            ? existing.length
                                ? 'agent.cloud.replaceLocal'
                                : 'agent.cloud.restore'
                            : services.length
                              ? 'agent.cloud.encrypt'
                              : 'agent.cloud.clear',
                    )
                }}
            </Button>
            <Button
                v-else-if="snapshot && (services.length || snapshot.providers.length)"
                variant="primary"
                :loading="busy === 'save'"
                :disabled="services.length > 30"
                @click="prepare()"
            >
                {{
                    t(
                        !services.length
                            ? 'agent.cloud.clear'
                            : snapshot.providers.length
                              ? 'agent.cloud.replace'
                              : 'agent.cloud.save',
                    )
                }}
            </Button>
        </template>
    </Dialog>
</template>

<style scoped>
.cloud-content {
    display: grid;
    gap: 12px;
    font-size: var(--zj-text-control);
    overflow-wrap: anywhere;
}
.cloud-content p[role='alert'] {
    color: var(--zj-status-danger-ink);
}
.cloud-content p {
    margin: 0;
    font-size: var(--zj-text-caption, 12px);
    color: var(--zj-heading-muted);
}
ul {
    list-style: none;
    padding: 0;
    margin: 0;
}
li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-block: 8px;
}
li + li {
    border-block-start: 1px solid var(--zj-border);
}
</style>
