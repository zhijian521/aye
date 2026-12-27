export function titleWithSuffix(title: string, suffix: string) {
    return title.slice(0, Math.min(74, 80 - suffix.length)) + suffix
}
