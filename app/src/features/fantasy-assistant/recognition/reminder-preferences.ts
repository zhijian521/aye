import fengyaoMaps from './fengyao-maps.json' with { type: 'json' }

export const reminderKey = 'aye.fantasy.reminder-preferences.v1'
export const sceneNames = fengyaoMaps.scenes.map(({ name }) => name)
export const defaultReminders = {
    封妖: true,
    妖王: false,
    梦魇夜叉: false,
    衣冠古丘: false,
    星宿: false,
    幼儿园: false,
}

export function reminderPreferences(saved: unknown) {
    const value = saved as { enabled?: Record<string, unknown>; scenes?: unknown[]; voice?: unknown } | null
    return {
        enabled: Object.fromEntries(
            Object.entries(defaultReminders).map(([kind, fallback]) => {
                const enabled = value?.enabled?.[kind]
                return [kind, typeof enabled === 'boolean' ? enabled : fallback]
            }),
        ),
        scenes: Array.isArray(value?.scenes) ? sceneNames.filter((name) => value.scenes?.includes(name)) : [],
        voice: value?.voice === true,
    }
}
