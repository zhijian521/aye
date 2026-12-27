import { defineConfig } from '@playwright/test'
import { minimumViewport } from '../tests/fixtures/desktop-viewport'

export default defineConfig({
    testDir: '../tests',
    testMatch: '**/note-catalog.spec.ts',
    use: { viewport: minimumViewport },
    outputDir: '../output/tests/notes',
})
