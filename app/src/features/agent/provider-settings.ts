import {
    reasoningEfforts,
    type ModelSettings,
    type PortableProvider,
    type ProviderSnapshot,
    type Service,
} from '../../contracts/agent-provider'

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
    return (
        Array.isArray(models) &&
        models.length <= 41 &&
        models.every(
            (value) =>
                typeof value === 'string' &&
                !!value.trim() &&
                value.trim().length <= 160 &&
                !/[\u0000-\u001f\u007f-\u009f]/.test(value),
        )
    )
}

export function validContextWindow(window: unknown): window is number | undefined {
    return (
        window === undefined ||
        (typeof window === 'number' && Number.isInteger(window) && window >= 1024 && window <= 2_000_000)
    )
}

export function modelSettings(provider: PortableProvider, id: string): ModelSettings {
    if (provider.model === id) {
        return { effort: provider.effort, contextWindow: provider.contextWindow }
    }
    return Object.hasOwn(provider.modelSettings ?? {}, id) ? provider.modelSettings![id] : {}
}

export function modelChoice(service: Service, model: string) {
    if (model !== service.model && !service.models?.includes(model)) return
    return { model, effort: modelSettings(service, model).effort }
}

export function portableProvider({
    name,
    baseUrl,
    model,
    models,
    contextWindow,
    effort,
    modelSettings,
}: PortableProvider): PortableProvider {
    return { name, baseUrl, model, models, contextWindow, effort, modelSettings }
}

export function validProviderSnapshot(value: ProviderSnapshot): boolean {
    return (
        !!value &&
        Number.isSafeInteger(value.revision) &&
        value.revision >= 0 &&
        Array.isArray(value.providers) &&
        value.providers.length <= 30 &&
        value.providers.every(
            (item) =>
                !!item &&
                typeof item.keyBundle === 'string' &&
                item.keyBundle.length >= 65 &&
                item.keyBundle.length <= 262144 &&
                item.keyBundle.length % 4 !== 0 &&
                /^v2\.[A-Za-z0-9_-]+$/.test(item.keyBundle) &&
                typeof item.name === 'string' &&
                !!item.name.trim() &&
                item.name.length <= 80 &&
                typeof item.baseUrl === 'string' &&
                !!item.baseUrl &&
                normalizeBase(item.baseUrl) === item.baseUrl &&
                validModels([item.model]) &&
                (item.models === undefined || (validModels(item.models) && item.models.length <= 40)) &&
                (item.modelSettings === undefined ||
                    (!!item.modelSettings &&
                        typeof item.modelSettings === 'object' &&
                        !Array.isArray(item.modelSettings) &&
                        Object.entries(item.modelSettings).every(
                            ([id, settings]) =>
                                id !== item.model &&
                                item.models?.includes(id) &&
                                !!settings &&
                                typeof settings === 'object' &&
                                validContextWindow(settings.contextWindow) &&
                                (settings.effort === undefined || reasoningEfforts.includes(settings.effort)),
                        ))) &&
                validContextWindow(item.contextWindow) &&
                (item.effort === undefined || reasoningEfforts.includes(item.effort)),
        )
    )
}
