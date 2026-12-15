import { invoke } from '@tauri-apps/api/core'

import type { AgentProvider } from '../contracts/agent-provider'

export const desktopAgentProvider: AgentProvider = {
  open: account => invoke('open_agent_provider', { account }),
  close: editId => invoke('close_agent_provider', { editId }),
  enter: (editId, draft, english) => invoke('enter_agent_key', { editId, draft, english }),
  test: (editId, draft, credentialId) => invoke('test_agent_provider', { editId, draft, credentialId }),
  save: (editId, draft, credentialId) => invoke('save_agent_provider', { editId, draft, credentialId }),
}
