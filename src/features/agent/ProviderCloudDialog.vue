<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'

import type { PortableProvider, ProviderCloudApi, ProviderSnapshot, Service } from '../../contracts/agent-provider'
import { t } from '../../localization'
import { Button, Dialog, InlineNotice } from '../../ui'
import { portableProvider, validProviderSnapshot } from './provider-settings'

const props = defineProps<{ api: ProviderCloudApi; services: Service[] }>()
const emit = defineEmits<{ close: []; restore: [provider: PortableProvider] }>()
const snapshot = ref<ProviderSnapshot>()
const busy = ref<'load' | 'save'>()
const feedback = ref<'failed' | 'saved' | 'conflict'>()
let mounted = true

onMounted(load)
onBeforeUnmount(() => {
    mounted = false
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
    if (busy.value || !snapshot.value) return
    busy.value = 'save'
    feedback.value = undefined
    try {
        const local = { revision: snapshot.value.revision, providers: props.services.map(portableProvider) }
        const result = await props.api.save(local)
        if (!validProviderSnapshot(result.snapshot) || !['saved', 'conflict'].includes(result.status)) throw new Error()
        if (mounted) {
            snapshot.value = result.snapshot
            feedback.value = result.status
        }
    } catch {
        if (mounted) feedback.value = 'failed'
    } finally {
        if (mounted) busy.value = undefined
    }
}
</script>

<template>
    <Dialog
        :open="true"
        :title="t('agent.cloud.title')"
        :description="t('agent.cloud.description')"
        :close-label="t('common.closeDialog')"
        @update:open="emit('close')"
    >
        <div class="cloud-content">
            <p v-if="busy === 'load'" role="status">{{ t('agent.cloud.loading') }}</p>
            <template v-else-if="snapshot">
                <p v-if="!snapshot.providers.length">{{ t('agent.cloud.empty') }}</p>
                <ul v-else>
                    <li v-for="(provider, index) in snapshot.providers" :key="index">
                        <div>
                            {{ provider.name }}
                            <p>{{ provider.baseUrl }} · {{ provider.model }}</p>
                        </div>
                        <Button size="sm" :disabled="!!busy" @click="emit('restore', provider)">{{
                            t('agent.cloud.use')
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
            <Button variant="ghost" @click="emit('close')">{{ t('common.cancel') }}</Button>
            <Button
                v-if="snapshot && (services.length || snapshot.providers.length)"
                variant="primary"
                :loading="busy === 'save'"
                :disabled="services.length > 30"
                @click="save"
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
    overflow-wrap: anywhere;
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
