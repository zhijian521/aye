import { readFile } from 'node:fs/promises'
import { defineConfig, mergeConfig } from 'vite'
import baseConfig from './vite.config'

export default mergeConfig(baseConfig, defineConfig({
  base: './',
  publicDir: false,
  plugins: [{
    name: 'zhijian-ui-font-licenses',
    async generateBundle() {
      for (const name of ['Nunito-OFL.txt', 'Resource-Han-Rounded-OFL.txt']) {
        const fileName = `licenses/${name}`
        const source = await readFile(new URL(`./public/${fileName}`, import.meta.url))
        this.emitFile({ type: 'asset', fileName, source })
      }
    },
  }],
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
