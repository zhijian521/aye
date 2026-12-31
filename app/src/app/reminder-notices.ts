import { onScopeDispose, watch, type Ref } from 'vue'
import { t } from '../localization'
import { createMessageQueue } from '../ui'
import { showReminderNotification } from '../desktop/reminders'
import { listenPetReminders, setPetReminder } from '../desktop/pet'
import type { PetNotice, PetNoticeEvent } from '../desktop/pet'
import type { ReminderItem, Reminders } from '../features/reminders/reminders'
import { clock } from '../features/reminders/schedule'
import { speakAssistantText } from '../features/fantasy-assistant/tools/alarms'
import type { PetLinks } from './pet-links'

const duration = 30_000
type Pending = { notice: PetNotice; item?: ReminderItem; open?: () => void }

export function reminderNotices(center: Reminders, desktop: boolean, pet?: Ref<boolean>, links?: PetLinks) {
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
                if (entry.item || !entry.notice.kind) inApp(entry)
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
        const { item, open } = current
        clearTimeout(timer)
        timer = undefined
        current = undefined
        if (item && (action === 'later' || action === 'complete')) void center.act(item, action)
        if (!pending.length) void setPetReminder(null).catch(() => {})
        advance()
        if (action === 'open' && links?.active.value && !document.querySelector('dialog[open]')) {
            if (item) links.openItem(item)
            else open?.()
        }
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

    function discard(matches: (entry: Pending) => boolean) {
        for (let i = pending.length - 1; i >= 0; i--) if (matches(pending[i])) pending.splice(i, 1)
        if (current && matches(current)) respond({ token: current.notice.token, action: 'dismiss' })
    }
    function prompt(kind: 'approval' | 'break', open?: () => void) {
        if (!listening || !center.prefs.value.enabled) return
        const review = kind === 'approval'
        if (!review && (current || pending.length)) return
        pending.push({
            notice: {
                token: crypto.randomUUID(),
                kind,
                time: review ? 'Agent' : t('settings.pet.pause'),
                title: review ? t('settings.pet.approval') : t('settings.pet.stretch'),
                later: '',
                close: t('shell.dismissAlarm'),
                complete: review ? t('settings.pet.review') : undefined,
            },
            open,
        })
        discard((entry) => entry.notice.kind === 'break' && review)
        advance()
    }
    if (links) {
        watch(links.scope, clearPet, { flush: 'sync' })
        watch(links.rest, (enabled) => {
            if (!enabled) discard((entry) => entry.notice.kind === 'break')
        })
        watch(links.breakDue, () => {
            if (links.rest.value) prompt('break')
        })
        watch(
            () => links.approval.value?.key,
            (key) => {
                discard((entry) => entry.notice.kind === 'approval')
                if (key)
                    prompt('approval', () => {
                        const request = links.approval.value
                        if (request?.key === key) request.open()
                    })
            },
            { immediate: true },
        )
        const saved = (kind: 'task' | 'habit', id?: string) =>
            discard((entry) => entry.item?.source?.kind === kind && entry.item.source.id === id)
        if (links.completed) watch(links.completed, (entry) => saved('task', entry?.id))
        watch(links.recorded, (entry) => saved('habit', entry?.id))
    }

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
            kind: links?.active.value ? source?.kind : undefined,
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
        if (item && options.voice) speakAssistantText(text)
        if (pet?.value && listening) {
            pending.push({ notice, item })
            discard((entry) => entry.notice.kind === 'break')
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
            discard((entry) => !!entry.item || !entry.notice.kind)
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
