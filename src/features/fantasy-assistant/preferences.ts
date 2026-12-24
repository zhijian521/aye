// 本机显示偏好与账本交易分开存放。写入失败时，界面保留之前的值。
const prefix = 'aye.fantasy.'
export function preference(key: 'automatic' | 'bill' | 'snapshots') {
    try {
        return localStorage.getItem(prefix + key) === 'true'
    } catch {
        return false
    }
}
export function savePreference(key: 'automatic' | 'bill' | 'snapshots' | 'landing', value: string | boolean) {
    try {
        localStorage.setItem(prefix + key, String(value))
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
