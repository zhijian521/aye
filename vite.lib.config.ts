import { defineConfig, mergeConfig } from 'vite'
import baseConfig from './vite.config'

export default mergeConfig(baseConfig, defineConfig({
  base: './',
  build: {
    outDir: 'dist-lib',
    // Library CSS and referenced fonts are emitted beside each other.
    assetsDir: '',
    lib: {
      entry: 'src/lib.ts',
      formats: ['es'],
      fileName: () => 'index.js',
      cssFileName: 'style',
    },
    rollupOptions: {
      external: ['vue', '@lucide/vue'],
    },
  },
}))
