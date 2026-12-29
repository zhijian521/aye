export const teamRoles = ['lead', 'developer', 'reviewer', 'tester'] as const
export type TeamRole = (typeof teamRoles)[number]

export interface TeamMember {
    id: string
    name: string
    role: TeamRole
    model: string
    instructions: string
}

export interface AgentTeam {
    id: string
    name: string
    enabled?: boolean
    members: TeamMember[]
}

export interface AgentTeamLibrary {
    version: number
    data: { teams: AgentTeam[] }
}

export interface ProjectTeamReceipt {
    name: string
    members: Omit<TeamMember, 'instructions'>[]
}

export interface ProjectTeamSelection {
    id: string
    version: number
    lease: string
}
