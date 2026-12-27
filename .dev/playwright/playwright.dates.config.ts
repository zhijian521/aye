import { defineConfig } from '@playwright/test'
import { minimumViewport } from '../tests/fixtures/desktop-viewport'

export default defineConfig({
    testDir: '../tests',
    testMatch: '**/task-dates.spec.ts',
    use: { viewport: minimumViewport },
    outputDir: '../output/tests/dates',
})
