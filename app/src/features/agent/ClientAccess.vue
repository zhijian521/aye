<script setup lang="ts">
import { ref, onBeforeUnmount } from 'vue'
import type { AgentClient, ClientAction, ClientView } from '../../contracts/agent-extensions'
import type { AgentAccount } from '../../contracts/agent-provider'
import { t } from '../../localization'
import { Button, SurfacePanel, SectionHeader } from '../../ui'
const props = defineProps<{
    api: AgentClient
    account: AgentAccount | null
    counts: () => Promise<{ pending: number; completed: number }>
}>()
const account = props.account
const view = ref<ClientView>()
const busy = ref(false)
const error = ref(false)
const expanded = ref(false)
let alive = true
let timer: number | undefined
function stop(id: string) {
    void props.api(account, { type: 'stop', id }).catch(() => {})
}
async function control(action: ClientAction) {
    if (!alive || busy.value) return
    window.clearTimeout(timer)
    busy.value = true
    error.value = false
    try {
        const result = await props.api(account, action)
        if (!alive) {
            if (result?.id && action.type === 'start') stop(result.id)
            return
        }
        view.value = result
    } catch {
        error.value = true
    } finally {
        busy.value = false
        if (alive && view.value?.id) timer = window.setTimeout(() => void control({ type: 'inspect' }), 1200)
    }
}
async function approve() {
    const current = view.value
    if (!current?.code || busy.value) return
    busy.value = true
    window.clearTimeout(timer)
    try {
        const counts = await props.counts()
        busy.value = false
        if (alive) await control({ type: 'approve', id: current.id, code: current.code, ...counts })
    } catch {
        busy.value = false
        error.value = true
        if (alive) timer = window.setTimeout(() => void control({ type: 'inspect' }), 3000)
    }
}
function history() {
    expanded.value = !expanded.value
    if (expanded.value) void control({ type: 'inspect' })
}
function event(action: string) {
    const names = ['read', 'revoked', 'expired', 'paired', 'started', 'approved'] as const
    const key = names.find((key) => key === action)
    return key ? t(`agent.client.${key}`) : ''
}
onBeforeUnmount(() => {
    alive = false
    window.clearTimeout(timer)
    if (view.value?.id) stop(view.value.id)
})
</script>
<template>
    <SurfacePanel as="section" variant="raised" class="access">
        <SectionHeader heading-id="agent-client" :title="t('agent.client.title')">
            <template #actions>
                <Button size="sm" variant="ghost" :disabled="busy" @click="history">{{
                    t('agent.client.history')
                }}</Button>
                <Button v-if="view?.id" size="sm" :disabled="busy" @click="control({ type: 'stop', id: view.id })">{{
                    t('agent.client.revoke')
                }}</Button>
                <Button v-else size="sm" :disabled="busy" @click="control({ type: 'start' })">{{
                    t('agent.client.start')
                }}</Button>
            </template>
        </SectionHeader>
        <p>{{ t('agent.client.scope') }}</p>
        <div v-if="view?.id" class="connection">
            <code>http://{{ view.host }}/pair</code>
            <template v-if="view.code">
                <code>{{ view.code }}</code>
                <span v-if="view.approved">{{ t('agent.client.approved') }}</span>
                <Button v-else size="sm" :disabled="busy" @click="approve">{{ t('agent.client.allow') }}</Button>
            </template>
        </div>
        <p v-if="error" role="alert">{{ t('agent.client.error') }}</p>
        <template v-if="expanded">
            <p v-if="!view?.audit?.length">{{ t('agent.ext.empty') }}</p>
            <p v-for="([date, kind], index) in view?.audit" :key="index">
                {{ new Date(date * 1000).toLocaleString() }} · {{ event(kind) }}
            </p>
        </template>
    </SurfacePanel>
</template>
<style scoped>
.access {
    display: grid;
    gap: var(--zj-space-md);
    font-size: var(--zj-text-control);
}
.access p {
    margin: 0;
    line-height: 1.6;
    color: var(--zj-heading-muted);
}
.connection {
    display: flex;
    align-items: center;
    gap: var(--zj-space-md);
    flex-wrap: wrap;
}
code {
    user-select: text;
}
</style>
