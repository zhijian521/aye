import { computed, ref } from 'vue'

import type { AgentEngine, AgentEngineInfo } from '../../contracts/agent-engine'
import { t } from '../../localization'

export function useProjectEngine(api: AgentEngine | undefined) {
    const info = ref<AgentEngineInfo>()
    const failure = ref<'missing' | 'download' | 'invalid' | 'failed' | 'unsupported'>()
    const pending = ref<'check' | 'install'>()

    async function load(install = false) {
        if (pending.value) return
        if (!api) {
            failure.value = 'unsupported'
            return
        }
        pending.value = install ? 'install' : 'check'
        failure.value = undefined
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
            if (reason === 'missing' || reason === 'download' || reason === 'unsupported') failure.value = reason
            else
                failure.value = ['incompatible', 'untrusted', 'invalidFile'].includes(String(reason))
                    ? 'invalid'
                    : 'failed'
        } finally {
            pending.value = undefined
        }
    }
    void load()
    const state = computed(() => ({
        ready: !!info.value && !pending.value,
        info: info.value,
        pending: !!pending.value,
        installable: failure.value === 'missing' || failure.value === 'invalid' || failure.value === 'download',
        status:
            pending.value === 'install'
                ? t('agent.oc.installing')
                : pending.value
                  ? t('agent.checking')
                  : failure.value
                    ? t(`agent.oc.${failure.value}`)
                    : t('agent.ready'),
    }))
    return { state, retry: () => load(state.value.installable) }
}

export type ProjectEngineState = ReturnType<typeof useProjectEngine>['state']['value']
