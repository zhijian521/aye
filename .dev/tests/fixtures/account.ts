import type { Page, Route } from '@playwright/test'

export async function mockIdleWorkspace(page: Page) {
    function readOnly(route: Route, json: unknown) {
        return route.request().method() === 'GET' ? route.fulfill({ json }) : route.fallback()
    }
    await page.route('**/api/v1/notes/catalog', (route) => readOnly(route, { revision: 0, entries: [] }))
    await page.route('**/api/v1/bookmarks', (route) => readOnly(route, { bookmarks: [] }))
    await page.route('**/api/v1/home-shortcuts', (route) => readOnly(route, { revision: 0, ids: null }))
    await page.route('**/api/v1/habits/changes*', (route) =>
        readOnly(route, {
            status: 'ready',
            revision: 0,
            reset: !new URL(route.request().url()).searchParams.has('since'),
            changes: [],
            nextOffset: null,
        }),
    )
}
