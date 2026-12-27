export const characterMetricGroups = [
    { value: 'attributes', label: '角色属性' },
    { value: 'training', label: '人物修炼' },
    { value: 'pet-training', label: '召唤兽修炼' },
    { value: 'school-skills', label: '师门技能' },
    { value: 'life-skills', label: '生活技能' },
    { value: 'story-skills', label: '剧情技能' },
] as const

export interface CharacterMetric {
    group: (typeof characterMetricGroups)[number]['value']
    name: string
    value: number
}

export interface CharacterAsset {
    assetId?: string
    name: string
    details: string
    slot?: string
    level?: number | null
    skills?: string[]
    portrait?: string
}

export interface WarehouseItem {
    id: string
    revision: number
    server: string
    group: 'equipment' | 'pets'
    asset: CharacterAsset
}

type Position = { group: WarehouseItem['group']; index: number }
export interface WarehouseTransfers {
    take: (Pick<WarehouseItem, 'id' | 'revision'> & { target: Position })[]
    put: Position[]
}

export interface CharacterDraft {
    id: string
    name: string
    server: string
    gameId?: string
    guild?: string
    school: string
    level: number | null
    metrics: CharacterMetric[]
    equipment: CharacterAsset[]
    pets: CharacterAsset[]
}

export interface CharacterProfile {
    draft: CharacterDraft
    revision: number
    savedAt: string
}

export interface CharacterStore {
    readonly spaceId?: string
    list(): Promise<CharacterProfile[]>
    saveOrder?(ids: string[]): Promise<void>
    history(id: string): Promise<CharacterProfile[]>
    save(draft: CharacterDraft, expectedRevision: number, transfers?: WarehouseTransfers): Promise<CharacterProfile>
    listWarehouse(): Promise<WarehouseItem[]>
    changeWarehouse(items: WarehouseItem[], remove: boolean): Promise<void>
    remove(id: string, expectedRevision: number): Promise<void>
}
