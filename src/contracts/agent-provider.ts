export interface AgentAccount {
  origin: string
  userId: string
}

export interface ProviderDraft {
  name: string
  baseUrl: string
  model: string
  alias: string
}

export interface SavedProvider extends ProviderDraft {
  id: string
  revision: number
  credentialId: string
}

export interface AgentProvider {
  open(account: AgentAccount | null): Promise<{ editId: string; provider: SavedProvider | null }>
  close(editId: string): Promise<void>
  enter(editId: string, draft: ProviderDraft, english: boolean): Promise<string | null>
  test(editId: string, draft: ProviderDraft, credentialId: string): Promise<number>
  save(editId: string, draft: ProviderDraft, credentialId: string): Promise<SavedProvider>
}

const errors = [
  'invalidUrl', 'invalidInput', 'keyDialog', 'invalidKey', 'keyRequired', 'storage', 'stale', 'signInRequired',
  'timeout', 'network', 'authentication', 'rateLimited', 'redirect', 'unavailable',
  'incompatible', 'modelUnavailable', 'incomplete',
] as const
export type ProviderError = typeof errors[number] | 'failed'

export function providerError(error: unknown): ProviderError {
  return errors.find(code => code === error) ?? 'failed'
}
