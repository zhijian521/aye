import { fileURLToPath } from 'node:url'
import { defineConfig } from '@playwright/test'
import { standardViewport } from '../tests/fixtures/desktop-viewport'

const dev = process.env.AYE_E2E_DEV === '1'
const port = dev ? 4180 : 4178
const origin = `http://127.0.0.1:${port}`

export default defineConfig({
    testDir: '../tests',
    testMatch: '**/*.spec.ts',
    // 每个用例独占页面、存储和账号，按用例而不是按文件分配进程，避免空闲进程等待最长的文件。
    fullyParallel: true,
    grepInvert: dev ? /@production\b/ : undefined,
    // 普通流程默认减少动效，自动点击不必等待动画稳定。验证真实动效的用例自行声明 no-preference。
    use: {
        viewport: standardViewport,
        baseURL: origin,
        browserName: 'chromium',
        reducedMotion: 'reduce',
        // Windows Chromium can keep the system zone even when Node uses a different TZ.
        timezoneId: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    outputDir: '../output/tests/browser',
    webServer: {
        cwd: fileURLToPath(new URL('../../', import.meta.url)),
        command: `npm run ${dev ? 'dev' : 'preview'} -- --mode e2e --host 127.0.0.1 --port ${port} --strictPort`,
        url: origin,
    },
})
