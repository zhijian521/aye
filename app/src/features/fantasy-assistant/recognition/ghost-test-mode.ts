const key = 'aye.fantasy.ghost-test-mode.v1'

export function readGhostTestMode() {
    try {
        return localStorage.getItem(key) === 'true'
    } catch {
        return false
    }
}

export function saveGhostTestMode(enabled: boolean) {
    try {
        localStorage.setItem(key, String(enabled))
        return true
    } catch {
        return false
    }
}
