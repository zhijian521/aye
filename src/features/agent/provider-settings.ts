import { reasoningEfforts, type PortableProvider, type ProviderSnapshot, type Service } from '../../contracts/agent-provider'

export const efforts = ['auto', ...reasoningEfforts] as const

export function normalizeBase(input: string) {
  const raw = input.trim()
  if (!/^https?:\/\/[^/?#@\\\s]+(?:\/[^?#\\\s]*)?$/i.test(raw)) return ''
  const url = URL.parse(raw)
  if (!url || (url.protocol !== 'https:' && !['127.0.0.1', '[::1]'].includes(url.hostname))) return ''
  const base = url.href.replace(/\/+$/, '')
  return base.endsWith('/responses') || base.length > 2048 ? '' : base
}

export function validModels(models: unknown): models is string[] {
  return Array.isArray(models) && models.length <= 40 && models.every(value => typeof value === 'string'
    && !!value.trim() && value.trim().length <= 160 && !/[\u0000-\u001f\u007f-\u009f]/.test(value))
}

export function validContextWindow(window: unknown): window is number | undefined {
  return window === undefined || (typeof window === 'number' && Number.isInteger(window) && window >= 1024 && window <= 2_000_000)
}

export function portableProvider({ name, baseUrl, model, models, contextWindow, effort }: Service): PortableProvider {
  return { name, baseUrl, model, models, contextWindow, effort }
}

export function validProviderSnapshot(value: ProviderSnapshot): boolean {
  return !!value && Number.isSafeInteger(value.revision) && value.revision >= 0
    && Array.isArray(value.providers) && value.providers.length <= 30
    && value.providers.every(item => !!item
      && typeof item.name === 'string' && !!item.name.trim() && item.name.length <= 80
      && typeof item.baseUrl === 'string' && !!item.baseUrl && normalizeBase(item.baseUrl) === item.baseUrl
      && validModels([item.model]) && (item.models === undefined || validModels(item.models))
      && validContextWindow(item.contextWindow) && (item.effort === undefined || reasoningEfforts.includes(item.effort)))
}
