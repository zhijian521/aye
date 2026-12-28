import { computed, ref } from 'vue'

import {
    OPEN_CODE_VERSION,
    type AgentEngine,
    type AgentEngineInfo,
    type EngineInventory,
} from '../../contracts/agent-engine'
import { t } from '../../localization'

function reasonText(reason: unknown) {
    const key = String(reason)
    switch (key) {
        case 'missing':
        case 'space':
        case 'busy':
        case 'download':
        case 'cancelled':
        case 'unsupported':
        case 'manifestUnavailable':
        case 'releaseUnavailable':
            return key
        case 'incompatible':
        case 'untrusted':
        case 'invalidFile':
            return 'invalid'
        default:
            return 'failed'
    }
}

export function useProjectEngine(api: AgentEngine | undefined) {
    const info = ref<AgentEngineInfo>()
    const failure = ref<ReturnType<typeof reasonText>>()
    const pending = ref<'check' | 'download' | 'import'>()
    const inventory = ref<EngineInventory>()
    let operation = 0

    async function load(action: NonNullable<typeof pending.value>) {
        if (pending.value) return
        if (!api) {
            failure.value = 'unsupported'
            return
        }
        if (action === 'import' && !api.manage) return

        const current = ++operation
        pending.value = action
        failure.value = undefined
        inventory.value = undefined
        let polling = false
        const timer =
            action === 'check'
                ? undefined
                : window.setInterval(async () => {
                      if (polling) return
                      polling = true
                      try {
                          const result = await api.manage?.({ type: 'status' })
                          if (current === operation && pending.value) inventory.value = result
                      } catch {
                          // Progress is optional. The installation result comes from the original request.
                      } finally {
                          polling = false
                      }
                  }, 450)
        try {
            const result =
                action === 'check'
                    ? await api.checkOpenCode()
                    : action === 'download'
                      ? await api.installOpenCode()
                      : (await api.manage?.({ type: 'import' }))?.ready
            if (result?.version !== OPEN_CODE_VERSION) throw 'incompatible'
            info.value = result
        } catch (reason) {
            info.value = undefined
            failure.value = reasonText(reason)
        } finally {
            window.clearInterval(timer)
            pending.value = undefined
        }
    }

    async function cancel() {
        if (!pending.value || pending.value === 'check') return
        try {
            await api?.manage?.({ type: 'cancel' })
        } catch {
            // The original installation request still owns the final result.
        }
    }

    void load('check')
    const state = computed(() => ({
        ready: !!info.value && !pending.value,
        info: info.value,
        version: OPEN_CODE_VERSION,
        pending: !!pending.value,
        installing: pending.value === 'download' || pending.value === 'import',
        progress:
            inventory.value?.busy && inventory.value.total > 0
                ? Math.min(100, Math.floor((inventory.value.received * 100) / inventory.value.total))
                : 0,
        status:
            pending.value === 'download'
                ? t('agent.oc.installing')
                : pending.value === 'import'
                  ? t('agent.oc.importing')
                  : pending.value
                    ? t('agent.checking')
                    : failure.value
                      ? t(`agent.oc.${failure.value}`)
                      : t('agent.ready'),
        error: !!failure.value && !['missing', 'cancelled', 'unsupported'].includes(failure.value),
        installable: !!failure.value && !['unsupported', 'releaseUnavailable'].includes(failure.value),
    }))
    return {
        state,
        check: () => load('check'),
        download: () => load('download'),
        importPackage: () => load('import'),
        cancel,
    }
}

export type ProjectEngineState = ReturnType<typeof useProjectEngine>['state']['value']
