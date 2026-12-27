import type { EarningsStore } from '../../../contracts/earnings'
import { today } from '../earnings/earnings-ledger'
import { deviceReady, readDevice, writeDevice } from './device-preferences'
import type { DesktopAssistantBackup } from '../../../contracts/assistant-backup'
import { defaultReminders, reminderKey, reminderPreferences, sceneNames } from '../recognition/reminder-preferences'
import { alarmStorageKey, alarmVoiceKey, parseAlarms } from './alarms'
import type { Alarms } from './alarms'

const format = 'aye-assistant'
const desktopVersion = 5
const ledgerVersion = 4
const limit = 16 * 1024 * 1024
const object = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value)

function ledgerPreview(ledger: unknown, profiles?: Set<unknown>) {
    if (
        !object(ledger) ||
        ledger.format !== 'aye-earnings' ||
        ledger.version !== ledgerVersion ||
        !object(ledger.pointCards) ||
        !Array.isArray(ledger.pointCards.sessions) ||
        !Array.isArray(ledger.entries) ||
        !Array.isArray(ledger.quickItems) ||
        !object(ledger.quickPresets)
    ) {
        throw new Error('invalid-backup')
    }
    const links = ledger.roleLinks
    if (
        !Array.isArray(links) ||
        links.some((link) => !object(link) || typeof link.roleId !== 'string' || typeof link.characterId !== 'string')
    )
        throw new Error('invalid-backup')
    const active = ledger.pointCards.sessions.filter((session) => session.seconds === null && !session.automatic).length
    const missing = profiles ? links.filter((link) => !profiles.has(link.characterId)).length : '—'
    return { active, count: links.length, missing, entries: ledger.entries.length }
}

function parseDesktop(desktop: unknown, version: unknown) {
    if (version === 1 && desktop === null) return null
    const collections = [
        'profiles',
        'history',
        'goals',
        'adjustments',
        'entries',
        'prices',
        'marketItems',
        'stock',
        'stockChanges',
        'warehouse',
    ]
    if (
        !object(desktop) ||
        version !== desktopVersion ||
        desktop.version !== version ||
        !object(desktop.stockOwners) ||
        !collections.every((key) => Array.isArray(desktop[key]))
    ) {
        throw new Error('invalid-backup')
    }
    return desktop
}

function parseBackup(backup: unknown) {
    if (!object(backup) || backup.format !== format || !object(backup.local)) throw new Error('invalid-backup')
    const { alarms, voice, reminders } = backup.local
    if (
        typeof voice !== 'boolean' ||
        !object(reminders) ||
        typeof reminders.voice !== 'boolean' ||
        !Array.isArray(reminders.scenes) ||
        reminders.scenes.some((scene: unknown) => typeof scene !== 'string' || !sceneNames.includes(scene))
    ) {
        throw new Error('invalid-backup')
    }
    const { enabled } = reminders
    if (!object(enabled) || !Object.keys(defaultReminders).every((kind) => typeof enabled[kind] === 'boolean')) {
        throw new Error('invalid-backup')
    }
    const desktop = parseDesktop(backup.desktop, backup.version)
    const preview =
        desktop && Array.isArray(desktop.profiles)
            ? ledgerPreview(desktop.ledger, new Set(desktop.profiles.map((row) => row[0])))
            : undefined
    return {
        kind: 'assistant' as const,
        preview,
        alarms: parseAlarms(alarms),
        voice,
        reminders: reminderPreferences(reminders),
        desktop,
    }
}

function localSnapshot() {
    return {
        alarms: parseAlarms(JSON.parse(readDevice(alarmStorageKey) ?? '[]')),
        voice: readDevice(alarmVoiceKey) === 'true',
        reminders: reminderPreferences(JSON.parse(readDevice(reminderKey) ?? 'null')),
    }
}

export async function assistantSnapshot(desktop?: DesktopAssistantBackup) {
    await deviceReady()
    const local = localSnapshot()
    const snapshot: unknown = desktop ? JSON.parse(await desktop.exportBackup()) : null
    const data = { format, version: desktop ? desktopVersion : 1, local, desktop: snapshot }
    parseBackup(data)
    return JSON.stringify(data)
}

export async function downloadAssistantBackup(desktop?: DesktopAssistantBackup) {
    downloadJson(format, await assistantSnapshot(desktop))
}

export function downloadJson(name: string, text: string) {
    const blob = new Blob([text], { type: 'application/json' })
    if (blob.size > limit) throw new Error('backup-too-large')
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${name}-${today()}.json`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function parseMarketBackup(text: string) {
    const value: unknown = JSON.parse(text)
    if (
        !object(value) ||
        value.format !== 'aye-market' ||
        value.version !== 1 ||
        !Array.isArray(value.prices) ||
        !Array.isArray(value.marketItems)
    )
        throw new Error('invalid-backup')
    return { text, prices: value.prices.length, items: value.marketItems.length }
}

export async function downloadMarketBackup(desktop: DesktopAssistantBackup) {
    const snapshot = parseMarketBackup(await desktop.exportBackup('market'))
    downloadJson('aye-market', snapshot.text)
}

export async function readMarketBackup(file: File) {
    if (file.size > limit) throw new Error('backup-too-large')
    return parseMarketBackup(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()))
}

export async function readAssistantBackup(file: File, canRestoreDesktop: boolean, ledger?: EarningsStore) {
    if (file.size > limit) throw new Error('backup-too-large')
    const bytes = await file.arrayBuffer()
    let backup: ReturnType<typeof parseBackup>
    try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
        const data: unknown = JSON.parse(text)
        if (object(data) && data.format === 'aye-earnings' && ledger && canRestoreDesktop) {
            const cards = await ledger.listPointCards(today().slice(0, 7)).catch(() => undefined)
            const profiles = cards?.profiles ? new Set(cards.profiles.map((profile) => profile.id)) : undefined
            return { kind: 'ledger' as const, text, preview: ledgerPreview(data, profiles) }
        }
        backup = parseBackup(data)
    } catch {
        throw new Error('invalid-backup')
    }
    if (backup.desktop && !canRestoreDesktop) throw new Error('desktop-required')
    return backup
}

export async function prepareClear(alarms: Alarms, desktop?: DesktopAssistantBackup, market = false) {
    if (market) {
        if (!desktop) throw new Error('desktop-required')
        const { text } = parseMarketBackup(await desktop.exportBackup('market'))
        return { scope: 'market' as const, text, clear: () => desktop.clearData('market', text) }
    }
    const text = await assistantSnapshot(desktop)
    const before = parseBackup(JSON.parse(text))
    const empty = { alarms: [], voice: false, reminders: reminderPreferences(null) }
    return {
        scope: 'assistant' as const,
        text,
        clear: () =>
            replacePreferences(
                empty,
                alarms,
                async () => {
                    if (desktop) await desktop.clearData('all', JSON.stringify(before.desktop))
                },
                before,
            ),
    }
}

export async function restoreAssistantBackup(
    backup: ReturnType<typeof parseBackup>,
    alarms: Alarms,
    desktop?: DesktopAssistantBackup,
) {
    if (backup.desktop && !desktop) throw new Error('desktop-required')
    await replacePreferences(backup, alarms, async () => {
        if (backup.desktop && desktop) await desktop.restoreBackup(JSON.stringify(backup.desktop))
    })
}

type LocalSnapshot = ReturnType<typeof localSnapshot>

async function replacePreferences(
    backup: LocalSnapshot,
    alarms: Alarms,
    apply: () => Promise<void>,
    expected?: LocalSnapshot,
) {
    await alarms.restorePreferences(backup.alarms, backup.voice, async () => {
        if (expected) {
            const { alarms, voice, reminders } = expected
            if (JSON.stringify(localSnapshot()) !== JSON.stringify({ alarms, voice, reminders }))
                throw new Error('data-changed')
        }
        const replacements = [
            [alarmStorageKey, JSON.stringify(backup.alarms)],
            [alarmVoiceKey, String(backup.voice)],
            [reminderKey, JSON.stringify(backup.reminders)],
        ] as const
        const previous = new Map(replacements.map(([key]) => [key, readDevice(key)]))
        const changed: (typeof replacements)[number][0][] = []
        try {
            for (const [key, value] of replacements) {
                if (previous.get(key) === value) continue
                await writeDevice(key, value)
                changed.push(key)
            }
            await apply()
        } catch (cause) {
            let recoveryFailed = false
            for (const key of changed.reverse()) {
                try {
                    const value = previous.get(key)
                    await writeDevice(key, value ?? null)
                } catch {
                    recoveryFailed = true
                }
            }
            if (recoveryFailed) throw new Error('recovery-failed')
            throw cause
        }
    })
}
