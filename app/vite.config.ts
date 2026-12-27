import { fileURLToPath } from 'node:url'
import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import vue from '@vitejs/plugin-vue'
import { defineConfig, type Connect, type Plugin } from 'vite'

import { version } from '../package.json'

function accountProxy() {
    // 本机开发代理只读取 API 端口，服务端 .env 不进入前端环境。
    const serviceEnv = new URL('../server/.env', import.meta.url)
    const configuredPort = existsSync(serviceEnv) ? parseEnv(readFileSync(serviceEnv, 'utf8')).PORT : undefined
    const apiPort = Number(process.env.PORT ?? configuredPort ?? 3100)
    if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535)
        throw new Error('账号服务 PORT 必须为 1–65535 的整数')
    return { '^/api/v1/': `http://127.0.0.1:${apiPort}` }
}

function isolatedTestApi(): Plugin {
    const register = ({ middlewares }: { middlewares: Connect.Server }) => {
        middlewares.use('/api/v1', (request, response) => {
            const path = request.originalUrl?.split('?')[0]
            response.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' })
            response.end(
                JSON.stringify({ code: 'e2e_unmocked_request', error: `未模拟的测试请求：${request.method} ${path}` }),
            )
        })
    }
    return { name: 'aye-isolated-test-api', configureServer: register, configurePreviewServer: register }
}

export default defineConfig(({ command, isPreview, mode }) => {
    const testing = mode === 'e2e'
    return {
        define: {
            __AYE_VERSION__: JSON.stringify(version),
            ...(testing && { 'import.meta.env.VITE_AYE_SERVICE_ORIGIN': JSON.stringify('') }),
        },
        plugins: [vue(), ...(testing ? [isolatedTestApi()] : [])],
        build: {
            ...(testing && { outDir: '../.dev/output/e2e', emptyOutDir: true }),
            rollupOptions: {
                input: ['index.html', 'pet.html'].map((name) => fileURLToPath(new URL(name, import.meta.url))),
            },
        },
        optimizeDeps: { entries: ['index.html', 'pet.html'] },
        server: {
            proxy: command === 'serve' && !isPreview && !testing ? accountProxy() : undefined,
            fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.dev/**', '**/server/**'] },
            watch: {
                // Rust builds can replace locked executables while the dev server runs.
                ignored: [
                    '**/src-tauri/target/**',
                    '**/src-tauri/gen/**',
                    '**/dist-lib/**',
                    '**/.dev/output/**',
                    '**/server/**',
                ],
            },
        },
    }
})
