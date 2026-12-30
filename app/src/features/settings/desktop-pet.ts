import { ref, watch } from 'vue'
import { activeLocale, t } from '../../localization'
import { petShortcuts, type PetLabels } from '../../contracts/pet'

const key = 'aye.settings.desktopPet'
const externalKey = 'aye.settings.petExternalKeys'

type Configure = (enabled: boolean, labels: PetLabels, externalKeys: boolean) => Promise<void>

export function useDesktopPet(configure: Configure) {
    const enabled = ref(false)
    const externalKeys = ref(false)
    const busy = ref(false)
    const failed = ref(false)
    const sessionOnly = ref(false)

    async function update(value: boolean, external: boolean) {
        if (busy.value) return
        busy.value = true
        failed.value = false
        const previous = enabled.value
        const previousExternal = externalKeys.value
        enabled.value = value
        externalKeys.value = external
        const locale = activeLocale.value
        try {
            await configure(
                value,
                {
                    open: t('settings.pet.open'),
                    reset: t('settings.pet.reset'),
                    quit: t('settings.pet.quit'),
                    title: t('settings.pet.title'),
                    locale,
                    actions: petShortcuts.map((id) => t(`settings.pet.${id}`)),
                    captions: petShortcuts.map((id) => t(`settings.pet.paw.${id}`)),
                },
                external,
            )
            try {
                localStorage.setItem(externalKey, String(external))
                localStorage.setItem(key, String(value))
                sessionOnly.value = false
            } catch {
                sessionOnly.value = true
            }
        } catch {
            enabled.value = previous
            // A failed restore must leave a way to start the pet without the optional focus probe.
            externalKeys.value = previous && previousExternal
            failed.value = true
        } finally {
            busy.value = false
            if (enabled.value && locale !== activeLocale.value) void setEnabled(true)
        }
    }

    function setEnabled(value: boolean) {
        return update(value, externalKeys.value)
    }
    function setExternalKeys(value: boolean) {
        if (enabled.value) return update(true, value)
    }

    try {
        externalKeys.value = localStorage.getItem(externalKey) === 'true'
        if (localStorage.getItem(key) === 'true') void setEnabled(true)
    } catch {
        /* The pet stays off until explicitly enabled. */
    }
    watch(activeLocale, () => {
        if (enabled.value) void setEnabled(true)
    })
    return { enabled, externalKeys, busy, failed, sessionOnly, setEnabled, setExternalKeys }
}

export type DesktopPet = ReturnType<typeof useDesktopPet>
