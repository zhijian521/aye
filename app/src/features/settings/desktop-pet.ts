import { ref, watch } from 'vue'
import { activeLocale, t } from '../../localization'
import { petShortcuts, type PetLabels } from '../../contracts/pet'

const key = 'aye.settings.desktopPet'

type Configure = (enabled: boolean, labels: PetLabels) => Promise<void>

export function useDesktopPet(configure: Configure) {
    const enabled = ref(false)
    const busy = ref(false)
    const failed = ref(false)
    const sessionOnly = ref(false)

    async function setEnabled(value: boolean) {
        if (busy.value) return
        busy.value = true
        failed.value = false
        const previous = enabled.value
        enabled.value = value
        const locale = activeLocale.value
        try {
            await configure(value, {
                open: t('settings.pet.open'),
                reset: t('settings.pet.reset'),
                quit: t('settings.pet.quit'),
                title: t('settings.pet.title'),
                locale,
                actions: petShortcuts.map((id) => t(`settings.pet.${id}`)),
                captions: petShortcuts.map((id) => t(`settings.pet.paw.${id}`)),
            })
            try {
                localStorage.setItem(key, String(value))
                sessionOnly.value = false
            } catch {
                sessionOnly.value = true
            }
        } catch {
            enabled.value = previous
            failed.value = true
        } finally {
            busy.value = false
            if (enabled.value && locale !== activeLocale.value) void setEnabled(true)
        }
    }

    try {
        if (localStorage.getItem(key) === 'true') void setEnabled(true)
    } catch {
        /* The pet stays off until explicitly enabled. */
    }
    watch(activeLocale, () => {
        if (enabled.value) void setEnabled(true)
    })
    return { enabled, busy, failed, sessionOnly, setEnabled }
}

export type DesktopPet = ReturnType<typeof useDesktopPet>
