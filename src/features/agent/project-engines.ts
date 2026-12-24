import { computed, ref, watch } from 'vue'

import type { AgentEngine, AgentEngineInfo } from '../../contracts/agent-engine'
import type { ProjectEngine } from '../../contracts/agent-projects'
import { t } from '../../localization'

export function useProjectEngines(
    api: AgentEngine | undefined,
    visible: () => boolean,
    codex: () => { ready: boolean; status: string; pending: boolean },
    retryCodex: () => void,
) {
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
            info.value = await (install ? api.installOpenCode() : api.checkOpenCode())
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
    watch(
        visible,
        (active) => {
            if (active && !info.value && !failure.value) void load()
        },
        { immediate: true },
    )
    const opencode = computed(() => ({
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
    const state = (kind: ProjectEngine) => (kind === 'opencode' ? opencode.value : { ...codex(), installable: false })
    return {
        opencode,
        state,
        retry: (kind: ProjectEngine) => (kind === 'opencode' ? load() : retryCodex()),
        install: () => load(true),
    }
}

export type ProjectEngines = ReturnType<typeof useProjectEngines>
