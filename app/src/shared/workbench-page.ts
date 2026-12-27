// Each turn owns a separate cursor for each catalog. Keep long rows within the model's tool output budget.
export function workbenchPage(limit = 64) {
    let snapshot: string | undefined
    return function page<T>(offset: unknown, rows: T[], extra = {}) {
        if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || (offset && !snapshot))
            return { error: 'invalidOffset' }
        const key = JSON.stringify(rows)
        if (offset && key !== snapshot) return { error: 'catalogChanged' }
        if (offset > rows.length) return { error: 'invalidOffset' }
        snapshot = key
        let length = 0
        let end = offset
        while (end < rows.length && end - offset < limit) {
            length += JSON.stringify(rows[end]).length + 1
            if (length > 10000 && end > offset) break
            end++
        }
        return {
            data: {
                ...extra,
                items: rows.slice(offset, end),
                total: rows.length,
                nextOffset: end < rows.length ? end : null,
            },
        }
    }
}
