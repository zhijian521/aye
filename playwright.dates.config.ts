import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  testMatch: '**/task-dates.spec.ts',
  outputDir: './test-results-dates',
})
