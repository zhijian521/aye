import { defineConfig } from '@playwright/test'

const origin = 'http://127.0.0.1:4178'

export default defineConfig({
  testDir: './tests',
  testMatch: 'workbench.spec.ts',
  use: { baseURL: origin, browserName: 'chromium' },
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4178 --strictPort',
    url: origin,
  },
})
