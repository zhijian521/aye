// 本机显示偏好与账本交易分开存放。写入失败时，界面保留之前的值。
const prefix = 'aye.fantasy.'
export function spaceKey(key: string, spaceId?: string) {
    return !spaceId || spaceId === 'guest' ? key : key + '.' + spaceId
}
export function preference(key: 'automatic' | 'bill' | 'snapshots', spaceId?: string) {
    try {
        return localStorage.getItem(spaceKey(prefix + key, spaceId)) === 'true'
    } catch {
        return false
    }
}
export function savePreference(
    key: 'automatic' | 'bill' | 'snapshots' | 'landing',
    value: string | boolean,
    spaceId?: string,
) {
    try {
        localStorage.setItem(spaceKey(prefix + key, key === 'landing' ? undefined : spaceId), String(value))
        return true
    } catch {
        return false
    }
}
export function landingPage() {
    try {
        const id = localStorage.getItem(prefix + 'landing')
        if (id && ['overview', 'characters', 'goals', 'accounts', 'warehouse', 'prices', 'earnings'].includes(id))
            return id
    } catch {
        /* 无偏好仍可进入账本 */
    }
    return 'earnings'
}
