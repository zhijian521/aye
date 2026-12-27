export interface AgentAccount {
    origin: string
    userId: string
}

export const reasoningEfforts = ['low', 'medium', 'high', 'xhigh'] as const

export interface ModelSettings {
    effort?: (typeof reasoningEfforts)[number]
    contextWindow?: number
}

export interface ProviderDraft {
    name: string
    baseUrl: string
    model: string
    models?: string[]
    modelSettings?: Record<string, ModelSettings>
    contextWindow?: number
    alias: string
    effort?: (typeof reasoningEfforts)[number]
}

export type PortableProvider = Omit<ProviderDraft, 'alias'>
export type CloudProvider = PortableProvider & { keyBundle: string }

export interface ProviderSnapshot {
    revision: number
    providers: CloudProvider[]
}

export interface ProviderCloudApi {
    load(): Promise<ProviderSnapshot>
    save(snapshot: ProviderSnapshot): Promise<{ status: 'saved' | 'conflict'; snapshot: ProviderSnapshot }>
}

export interface SavedProvider extends ProviderDraft {
    id: string
    revision: number
    credentialId: string
}

export interface Service extends SavedProvider {
    version: number
    enabled: boolean
    keys: { id: string; alias: string; enabled: boolean; testedAt: number | null; latency: number | null }[]
}

export interface ProviderCatalog {
    editId: string
    provider: SavedProvider | null
    services: Service[]
}

export interface ProviderSelection {
    id: string
    version: number
    keyId: string
}

export type ProviderAction = 'default' | 'toggle' | 'delete' | 'toggleKey' | 'deleteKey'

export interface AgentProvider {
    seal(editId: string, password: string, selections: ProviderSelection[]): Promise<string[]>
    restore(
        editId: string,
        password: string,
        input: { draft: ProviderDraft; keyBundle: string; target: ProviderSelection | null },
    ): Promise<ProviderCatalog>
    open(account: AgentAccount | null): Promise<ProviderCatalog>
    close(editId: string): Promise<void>
    enter(
        editId: string,
        draft: ProviderDraft,
        english: boolean,
        selection: ProviderSelection | null,
        secret?: string,
    ): Promise<string | null>
    copyKey(editId: string, credentialId: string, selection: ProviderSelection | null): Promise<void>
    test(
        editId: string,
        draft: ProviderDraft,
        credentialId: string,
        selection: ProviderSelection | null,
        image?: boolean,
    ): Promise<number>
    models(
        editId: string,
        draft: ProviderDraft,
        credentialId: string,
        selection: ProviderSelection | null,
    ): Promise<string[]>
    save(
        editId: string,
        draft: ProviderDraft,
        credentialId: string,
        selection: ProviderSelection | null,
    ): Promise<SavedProvider & { catalog: ProviderCatalog }>
    manage(editId: string, selection: ProviderSelection, action: ProviderAction): Promise<ProviderCatalog>
}

const errors = [
    'invalidUrl',
    'invalidInput',
    'clipboard',
    'keyDialog',
    'invalidKey',
    'keyRequired',
    'storage',
    'stale',
    'signInRequired',
    'timeout',
    'network',
    'authentication',
    'rateLimited',
    'redirect',
    'unavailable',
    'incompatible',
    'modelUnavailable',
    'incomplete',
    'modelsUnavailable',
    'duplicateAlias',
] as const
export type ProviderError = (typeof errors)[number] | 'failed'

export function providerError(error: unknown): ProviderError {
    return errors.find((code) => code === error) ?? 'failed'
}
