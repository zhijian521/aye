import { deviceReady, readDevice, writeDevice } from './device-preferences'
import type { DesktopAssistantBackup } from '../../../contracts/assistant-backup'
import { defaultReminders, reminderKey, reminderPreferences, sceneNames } from '../recognition/reminder-preferences'
import { alarmStorageKey, alarmVoiceKey, parseAlarms } from './alarms'
import type { Alarms } from './alarms'

const format = 'aye-assistant'
const limit = 16 * 1024 * 1024
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

function parseBackup(text: string) {
  const backup: unknown = JSON.parse(text)
  if (!object(backup) || backup.format !== format || (backup.version !== 1 && backup.version !== 2 && backup.version !== 3) || !object(backup.local)
    || !(backup.desktop === null ? backup.version === 1 : object(backup.desktop) && backup.desktop.version === backup.version)) {
    throw new Error('invalid-backup')
  }
  const { alarms, voice, reminders } = backup.local
  if (typeof voice !== 'boolean' || !object(reminders) || typeof reminders.voice !== 'boolean'
    || !Array.isArray(reminders.scenes)
    || reminders.scenes.some((scene: unknown) => typeof scene !== 'string' || !sceneNames.includes(scene))) {
    throw new Error('invalid-backup')
  }
  const { enabled } = reminders
  if (!object(enabled) || !Object.keys(defaultReminders).every((kind) => typeof enabled[kind] === 'boolean')) {
    throw new Error('invalid-backup')
  }
  return { alarms: parseAlarms(alarms), voice, reminders: reminderPreferences(reminders), desktop: backup.desktop }
}

export async function downloadAssistantBackup(desktop?: DesktopAssistantBackup) {
  await deviceReady()
  const local = {
    alarms: parseAlarms(JSON.parse(readDevice(alarmStorageKey) ?? '[]')),
    voice: readDevice(alarmVoiceKey) === 'true',
    reminders: reminderPreferences(JSON.parse(readDevice(reminderKey) ?? 'null')),
  }
  const snapshot: unknown = desktop ? JSON.parse(await desktop.exportBackup()) : null
  const version = object(snapshot) ? snapshot.version : 1
  const blob = new Blob([JSON.stringify({ format, version, local, desktop: snapshot })], { type: 'application/json' })
  if (blob.size > limit) throw new Error('backup-too-large')
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `aye-assistant-${new Date().toISOString().slice(0, 10)}.json`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export async function readAssistantBackup(file: File, canRestoreDesktop: boolean) {
  if (file.size > limit) throw new Error('backup-too-large')
  const bytes = await file.arrayBuffer()
  let backup: ReturnType<typeof parseBackup>
  try {
    backup = parseBackup(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw new Error('invalid-backup')
  }
  if (backup.desktop && !canRestoreDesktop) throw new Error('desktop-required')
  return backup
}

export async function restoreAssistantBackup(
  backup: Awaited<ReturnType<typeof readAssistantBackup>>, alarms: Alarms, desktop?: DesktopAssistantBackup,
) {
  if (backup.desktop && !desktop) throw new Error('desktop-required')
  await alarms.restorePreferences(backup.alarms, backup.voice, async () => {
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
      if (backup.desktop && desktop) await desktop.restoreBackup(JSON.stringify(backup.desktop))
    } catch (cause) {
      let recoveryFailed = false
      for (const key of changed.reverse()) {
        try {
          const value = previous.get(key)
          await writeDevice(key, value ?? null)
        } catch { recoveryFailed = true }
      }
      if (recoveryFailed) throw new Error('recovery-failed')
      throw cause
    }
  })
}
