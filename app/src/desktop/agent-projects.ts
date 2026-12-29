import { invoke } from '@tauri-apps/api/core'

import { listen } from '@tauri-apps/api/event'

import type { AgentProjects } from '../contracts/agent-projects'

export const desktopAgentProjects: AgentProjects = {
    sandbox: (account, workId) => invoke('sandbox_agent_project', { account, workId }),
    list: (account) => invoke('list_agent_projects', { account }),
    choose: (account) => invoke('choose_agent_project', { account }),
    read: (account, projectId) => invoke('read_agent_project', { account, projectId }),
    openFolder: (account, projectId) => invoke('open_agent_project_folder', { account, projectId }),
    manage: (account, projectId, action) => invoke('manage_agent_project', { account, projectId, action }),
    files: (account, projectId) => invoke('list_agent_project_files', { account, projectId }),
    listWork: (account, query) => invoke('list_agent_project_work', { account, query }),
    teamActivity: (account) => invoke('list_agent_team_activity', { account }),
    acknowledgeTeamResult: (account, workId, action) =>
        invoke('acknowledge_agent_team_result', { account, workId, action }),
    onWorkChange: (refresh) => listen('agent-project-work-changed', refresh),
    clearWork: (account, projectId) => invoke('clear_agent_project_work', { account, projectId }),
    startWork: (account, input) => invoke('start_agent_project_work', { account, input }),
    decideWork: (account, workId, approval, decision) =>
        invoke('decide_agent_project_work', { account, workId, approval, decision }),
}
