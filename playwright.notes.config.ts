import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  testMatch: '**/note-catalog.spec.ts',
  outputDir: './test-results-notes',
})
