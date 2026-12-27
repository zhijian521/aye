import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

export default defineConfig({
    base: './',
    publicDir: false,
    plugins: [
        vue(),
        {
            name: 'zhijian-ui-font-licenses',
            async generateBundle() {
                for (const name of ['Nunito-OFL.txt', 'Resource-Han-Rounded-OFL.txt']) {
                    const fileName = `licenses/${name}`
                    const source = await readFile(new URL(`./public/${fileName}`, import.meta.url))
                    this.emitFile({ type: 'asset', fileName, source })
                }
            },
        },
    ],
    build: {
        outDir: 'dist-lib',
        // Library CSS and referenced fonts are emitted beside each other.
        assetsDir: '',
        lib: {
            entry: fileURLToPath(new URL('./src/lib.ts', import.meta.url)),
            formats: ['es'],
            fileName: () => 'index.js',
            cssFileName: 'style',
        },
        rollupOptions: {
            external: ['vue'],
        },
    },
})
