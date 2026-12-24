import { computed, ref } from 'vue'
import { createI18n } from 'vue-i18n'
import zhCN from './messages/zh-CN'
import type enUS from './messages/en-US'

type MessageSchema = typeof zhCN
export type MessageKey = keyof MessageSchema

export const defaultLocale = 'zh-CN'
export const supportedLocales = [defaultLocale, 'en-US'] as const
export type Locale = (typeof supportedLocales)[number]
export type LanguagePreference = Locale | 'system'
const preferenceKey = 'aye.settings.language'

function readPreference(): LanguagePreference {
    try {
        const saved = localStorage.getItem(preferenceKey)
        if (saved === 'system' || supportedLocales.some((locale) => locale === saved))
            return saved as LanguagePreference
    } catch {
        /* Restricted storage does not prevent use for this session. */
    }
    return defaultLocale
}

function systemLocale(): Locale {
    for (const tag of navigator.languages?.length ? navigator.languages : [navigator.language]) {
        const language = tag?.split('-')[0]?.toLowerCase()
        if (language === 'zh') return defaultLocale
        if (language === 'en') return 'en-US'
    }
    return defaultLocale
}

const messages: Record<string, MessageSchema> = { [defaultLocale]: zhCN }
export const i18n = createI18n({
    legacy: false,
    globalInjection: false,
    locale: defaultLocale as string,
    fallbackLocale: defaultLocale,
    messages,
})
const { global } = i18n
export const activeLocale = computed(() => global.locale.value as Locale)
const preference = ref<LanguagePreference>(defaultLocale)
const selectedPreference = ref<LanguagePreference>(defaultLocale)
const loading = ref(false)
const failed = ref(false)
export const languagePreference = computed(() => selectedPreference.value)
export const languageLoading = computed(() => loading.value)
export const languageLoadFailed = computed(() => failed.value)
let request = 0
type LocaleModule = { default: MessageSchema & Record<Exclude<keyof typeof enUS, MessageKey>, never> }
// One async entry per language keeps the switch atomic even with feature-level dictionaries.
const loaders = { 'en-US': () => import('./messages/en-US') } satisfies Record<
    Exclude<Locale, typeof defaultLocale>,
    () => Promise<LocaleModule>
>

export function t(key: MessageKey, values?: Record<string, string | number>, plural?: number) {
    if (plural !== undefined) return global.t(key, values ?? {}, plural)
    return values ? global.t(key, values) : global.t(key)
}

const dateStyle = computed(() => new Intl.DateTimeFormat(activeLocale.value, { dateStyle: 'medium', timeZone: 'UTC' }))
const dateTimeStyle = computed(
    () => new Intl.DateTimeFormat(activeLocale.value, { dateStyle: 'medium', timeStyle: 'short' }),
)

export function formatDateKey(key: string) {
    // A stored calendar day is not an instant: UTC avoids crossing into another day when formatting.
    if (activeLocale.value === 'zh-CN') return key
    const day = new Date(`${key}T00:00:00Z`)
    return Number.isFinite(day.getTime()) ? dateStyle.value.format(day) : key
}

const wallClockStyle = computed(
    () => new Intl.DateTimeFormat(activeLocale.value, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }),
)

export function formatDateTime(value: string) {
    const wallClock = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value)
    const date = new Date(wallClock ? value.replace(' ', 'T') + 'Z' : value)
    return Number.isFinite(date.getTime()) ? (wallClock ? wallClockStyle : dateTimeStyle).value.format(date) : value
}

export const documentTreeToggleLabel = (label: string, expanded: boolean) =>
    t(expanded ? 'common.collapseItem' : 'common.expandItem', { label })

export const dismissMessageLabel = (text: string) => t('common.dismissMessage', { text })

export async function setLanguage(next: LanguagePreference, persist = true) {
    const current = ++request
    const locale = next === 'system' ? systemLocale() : next
    selectedPreference.value = next
    failed.value = false
    const needsLoad = locale !== defaultLocale && !global.availableLocales.some((loaded) => loaded === locale)
    loading.value = needsLoad
    try {
        if (needsLoad) {
            const { default: messages } = await loaders[locale]()
            if (current !== request) return
            global.setLocaleMessage(locale, messages)
        }
        global.locale.value = locale
        document.documentElement.lang = locale
        preference.value = next
        if (persist) {
            try {
                localStorage.setItem(preferenceKey, next)
            } catch {
                /* Keep the selection in memory. */
            }
        }
    } catch {
        if (current === request) {
            selectedPreference.value = preference.value
            failed.value = true
        }
    } finally {
        if (current === request) loading.value = false
    }
}

export async function initializeLanguage() {
    window.addEventListener('languagechange', () => {
        // Respect a manual selection even while its language pack is still loading.
        if (selectedPreference.value === 'system') void setLanguage('system')
    })
    await setLanguage(readPreference(), false)
}
