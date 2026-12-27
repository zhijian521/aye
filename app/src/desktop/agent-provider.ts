import { invoke } from '@tauri-apps/api/core'

import type { AgentProvider } from '../contracts/agent-provider'

export const desktopAgentProvider: AgentProvider = {
    seal: (editId, password, selections) => invoke('seal_agent_providers', { editId, password, selections }),
    restore: (editId, password, input) => invoke('restore_agent_provider', { editId, password, input }),
    open: (account) => invoke('open_agent_provider', { account }),
    close: (editId) => invoke('close_agent_provider', { editId }),
    enter: (editId, draft, english, selection, secret) =>
        invoke('enter_agent_key', { editId, draft, english, selection, secret }),
    copyKey: (editId, credentialId, selection) => invoke('copy_agent_key', { editId, credentialId, selection }),
    test: (editId, draft, credentialId, selection, image) =>
        invoke('test_agent_provider', { editId, draft, credentialId, selection, image }),
    models: (editId, draft, credentialId, selection) =>
        invoke('list_agent_models', { editId, draft, credentialId, selection }),
    save: (editId, draft, credentialId, selection) =>
        invoke('save_agent_provider', { editId, draft, credentialId, selection }),
    manage: (editId, selection, action) => invoke('manage_agent_provider', { editId, selection, action }),
}
