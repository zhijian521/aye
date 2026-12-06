import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

import { version } from './package.json'

function accountProxy() {
  // 本机开发代理只读取 API 端口，服务端 .env 不进入前端环境。
  const serviceEnv = new URL('./server/.env', import.meta.url)
  const configuredPort = existsSync(serviceEnv) ? parseEnv(readFileSync(serviceEnv, 'utf8')).PORT : undefined
  const apiPort = Number(process.env.PORT ?? configuredPort ?? 3100)
  if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535) throw new Error('账号服务 PORT 必须为 1–65535 的整数')
  return { '^/api/v1/': `http://127.0.0.1:${apiPort}` }
}

export default defineConfig(({ command, isPreview }) => ({
  define: { __AYE_VERSION__: JSON.stringify(version) },
  plugins: [vue()],
  optimizeDeps: { entries: ['index.html'] },
  server: {
    proxy: command === 'serve' && !isPreview ? accountProxy() : undefined,
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/server/**'] },
    watch: {
      // Rust builds can replace locked executables while the dev server runs.
      ignored: ['**/src-tauri/target/**', '**/src-tauri/gen/**', '**/dist-lib/**', '**/server/**'],
    },
  },
}))
