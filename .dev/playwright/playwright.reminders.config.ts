import { defineConfig } from '@playwright/test'

export default defineConfig({
    testDir: '../tests',
    testMatch: '**/reminder-schedule.spec.ts',
    outputDir: '../output/tests/reminders',
})
