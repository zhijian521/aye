import { defineConfig } from '@playwright/test'
import { standardViewport } from './tests/fixtures/desktop-viewport'

const dev = process.env.AYE_E2E_DEV === '1'
const port = dev ? 4180 : 4178
const origin = `http://127.0.0.1:${port}`

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  grepInvert: dev ? /@production\b/ : undefined,
  use: { viewport: standardViewport, baseURL: origin, browserName: 'chromium' },
  webServer: {
    command: `npm run ${dev ? 'dev' : 'preview'} -- --mode e2e --host 127.0.0.1 --port ${port} --strictPort`,
    url: origin,
  },
})
