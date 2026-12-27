import { computed, ref } from 'vue'

import type { AgentEngine, AgentEngineInfo, EngineInventory, EngineOperation } from '../../contracts/agent-engine'
import { t } from '../../localization'

export function useProjectEngine(api: AgentEngine | undefined) {
    const info = ref<AgentEngineInfo>()
    const failure = ref<
        'missing' | 'download' | 'invalid' | 'failed' | 'unsupported' | 'space' | 'busy' | 'cancelled' | 'removed'
    >()
    const inventory = ref<EngineInventory>()
    const managementError = ref('')
    const managing = ref(false)
    const confirmRemove = ref('')
    function reasonText(reason: unknown) {
        const key = String(reason)
        if (
            key === 'space' ||
            key === 'busy' ||
            key === 'download' ||
            key === 'cancelled' ||
            key === 'removed' ||
            key === 'missing' ||
            key === 'unsupported'
        )
            return key
        return ['incompatible', 'untrusted', 'invalidFile'].includes(key) ? 'invalid' : 'failed'
    }
    async function status() {
        if (!api?.manage) return
        try {
            const result = await api.manage({ type: 'status' })
            if (result) inventory.value = result
        } catch {
            managementError.value = t('agent.oc.failed')
        }
    }
    async function cancel() {
        try {
            await api?.manage?.({ type: 'cancel' })
        } catch {
            managementError.value = t('agent.oc.failed')
        }
    }
    async function change(action: EngineOperation) {
        if (!api?.manage || pending.value) return
        if (action.type === 'remove' && confirmRemove.value !== action.version) {
            confirmRemove.value = action.version
            return
        }
        managementError.value = confirmRemove.value = ''
        pending.value = action.type === 'download' || action.type === 'import' ? 'install' : 'check'
        const timer = window.setInterval(() => void status(), 450)
        try {
            inventory.value = await api.manage(action)
            try {
                info.value = await api.checkOpenCode()
                failure.value = undefined
            } catch (reason) {
                info.value = undefined
                failure.value = reasonText(reason)
            }
        } catch (reason) {
            if (reason !== 'cancelled') managementError.value = t(`agent.oc.${reasonText(reason)}`)
        } finally {
            window.clearInterval(timer)
            pending.value = undefined
            await status()
        }
    }
    function toggleManager() {
        managing.value = !managing.value
        confirmRemove.value = managementError.value = ''
        if (managing.value) void status()
    }
    const pending = ref<'check' | 'install'>()

    async function load(install = false) {
        if (pending.value) return
        managementError.value = confirmRemove.value = ''
        if (!api) {
            failure.value = 'unsupported'
            return
        }
        pending.value = install ? 'install' : 'check'
        failure.value = undefined
        const timer = window.setInterval(() => {
            if (pending.value === 'install') void status()
        }, 450)
        try {
            if (install) info.value = await api.installOpenCode()
            else {
                try {
                    info.value = await api.checkOpenCode()
                } catch (reason) {
                    if (!['missing', 'incompatible', 'untrusted', 'invalidFile'].includes(String(reason))) throw reason
                    pending.value = 'install'
                    info.value = await api.installOpenCode()
                }
            }
        } catch (reason) {
            info.value = undefined
            failure.value = reasonText(reason)
        } finally {
            window.clearInterval(timer)
            if (managing.value) void status()
            pending.value = undefined
        }
    }
    void load()
    const state = computed(() => ({
        ready: !!info.value && !pending.value,
        info: info.value,
        pending: !!pending.value,
        installing: pending.value === 'install',
        progress: inventory.value?.busy
            ? Math.min(100, Math.floor((inventory.value.received * 100) / inventory.value.total))
            : 0,
        installable: !!failure.value && !['failed', 'unsupported', 'busy'].includes(failure.value),
        status:
            pending.value === 'install'
                ? t('agent.oc.installing')
                : pending.value
                  ? t('agent.checking')
                  : failure.value
                    ? t(`agent.oc.${failure.value}`)
                    : t('agent.ready'),
    }))
    return {
        state,
        inventory,
        change,
        cancel,
        managing,
        toggleManager,
        managementError,
        confirmRemove,
        retry: () => load(state.value.installable),
    }
}

export type ProjectEngineState = ReturnType<typeof useProjectEngine>['state']['value']
