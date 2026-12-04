import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [vue()],
  server: {
    watch: {
      // Rust builds can replace locked executables while the dev server runs.
      ignored: ['**/src-tauri/target/**', '**/src-tauri/gen/**', '**/dist-lib/**'],
    },
  },
})
