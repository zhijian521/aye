import { onScopeDispose, watch, type Ref } from 'vue'
import { t } from '../localization'
import { createMessageQueue } from '../ui'
import { showReminderNotification } from '../desktop/reminders'
import { listenPetReminders, setPetReminder } from '../desktop/pet'
import type { PetNotice, PetNoticeEvent } from '../desktop/pet'
import type { ReminderItem, Reminders } from '../features/reminders/reminders'
import { clock } from '../features/reminders/schedule'
import { speakAssistantText, type Alarms } from '../features/fantasy-assistant/tools/alarms'

const duration = 30_000
type Pending = { notice: PetNotice; item?: ReminderItem }

export function reminderNotices(center: Reminders, game: Alarms, desktop: boolean, pet?: Ref<boolean>) {
    const messages = createMessageQueue()
    const pending: Pending[] = []
    let current: Pending | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let remaining = duration
    let started = 0
    let listening: Promise<() => void> | undefined

    function clearPet() {
        clearTimeout(timer)
        timer = undefined
        pending.length = 0
        if (current) void setPetReminder(null).catch(() => {})
        current = undefined
    }

    function resume(token: string) {
        if (timer !== undefined) return
        started = performance.now()
        timer = setTimeout(() => respond({ token, action: 'dismiss' }), remaining)
    }
    function advance() {
        if (current) return
        const entry = pending.shift()
        if (!entry || !listening) return
        current = entry
        const token = entry.notice.token
        void listening
            .then(async () => {
                if (current !== entry) return
                remaining = duration
                resume(token)
                await setPetReminder(entry.notice)
            })
            .catch(() => {
                if (current !== entry) return
                current = undefined
                clearTimeout(timer)
                timer = undefined
                void setPetReminder(null).catch(() => {})
                inApp(entry)
                advance()
            })
    }
    function respond({ token, action }: PetNoticeEvent) {
        if (!current || current.notice.token !== token) return
        if (action === 'resume') return resume(token)
        if (action === 'pause') {
            if (timer !== undefined) remaining = Math.max(0, remaining - (performance.now() - started))
            clearTimeout(timer)
            timer = undefined
            return
        }
        const { item } = current
        clearTimeout(timer)
        timer = undefined
        current = undefined
        if (item && (action === 'later' || action === 'complete')) void center.act(item, action)
        if (!pending.length) void setPetReminder(null).catch(() => {})
        advance()
    }
    if (pet)
        watch(
            pet,
            (enabled, _, cleanup) => {
                if (!enabled) return
                const subscription = listenPetReminders(respond)
                listening = subscription
                void subscription.catch(() => {})
                cleanup(() => {
                    listening = undefined
                    clearPet()
                    void subscription.then((stop) => stop()).catch(() => {})
                })
            },
            { immediate: true },
        )
    onScopeDispose(clearPet)

    function inApp({ notice, item }: Pending) {
        if (!item) return messages.show(notice.title, { duration })
        const handle = (action: 'complete' | 'later') => {
            if (!id || !messages.items.value.some((entry) => entry.id === id)) return
            messages.dismiss(id)
            void center.act(item, action)
        }
        const id = messages.show(t('shell.alarmNotice', { names: item.name }), {
            duration,
            action: { label: notice.later, onClick: () => handle('later') },
            secondaryAction: notice.complete
                ? { label: notice.complete, onClick: () => handle('complete') }
                : undefined,
        })
    }
    function display(title: string, item?: ReminderItem) {
        const source = item?.source
        const notice: PetNotice = {
            token: crypto.randomUUID(),
            title: Array.from(title).slice(0, 160).join(''),
            time: item?.at ? clock(item.at) : t('reminders.preview'),
            close: t('shell.dismissAlarm'),
            later: item ? t('reminders.later', { minutes: source ? 10 : 5 }) : '',
            complete:
                source &&
                (source.minutes
                    ? t('reminders.notifyHabit', { amount: source.minutes })
                    : t(source.kind === 'habit' ? 'reminders.checkIn' : 'reminders.complete')),
        }
        const options = center.prefs.value
        const text = t('shell.alarmNotice', { names: title })
        if (item && (item.game ? game.voiceEnabled.value : options.voice)) speakAssistantText(text)
        if (pet?.value && listening) {
            pending.push({ notice, item })
            advance()
            return
        }
        if (item && desktop && options.system && (document.hidden || !document.hasFocus())) {
            void showReminderNotification(text)
                .then((ok) => {
                    center.permissionError.value = ok ? '' : t('reminders.notifyError')
                })
                .catch(() => {
                    center.permissionError.value = t('reminders.notifyError')
                })
        }
        inApp({ notice, item })
    }
    watch(center.previewName, (name) => {
        if (!name) return
        display(t('reminders.previewOnly', { name }))
        center.previewName.value = ''
    })
    watch(center.fired, (items) => {
        if (!items.length) {
            messages.clear()
            clearPet()
            return
        }
        for (const item of items) display(item.name, item)
    })
    watch(
        () => center.prefs.value.enabled,
        (enabled) => {
            if (!enabled) {
                messages.clear()
                clearPet()
            }
        },
    )
    watch(center.issue, (warning) => {
        if (warning) messages.show(warning, { duration, tone: 'warning' })
    })
    watch([center.storage.syncError, center.storage.conflict], ([problem, conflict]) => {
        if (problem || conflict)
            messages.show(conflict ? t('reminders.conflict') : problem, {
                tone: 'warning',
                duration,
                action: { label: t('reminders.title'), onClick: () => center.commands.manage() },
            })
    })
    return messages
}
