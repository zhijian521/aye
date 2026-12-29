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
