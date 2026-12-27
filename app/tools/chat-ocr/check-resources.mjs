import { readFileSync, statSync } from 'node:fs'

if (process.env.TAURI_ENV_PLATFORM && process.env.TAURI_ENV_PLATFORM !== 'windows') process.exit(0)

const staged = JSON.parse(readFileSync(new URL('./resources.json', import.meta.url), 'utf8'))
const models = new URL('../../src-tauri/models/', import.meta.url)
const paths = ['ppocr_keys_v1.txt', ...staged.map((name) => `chat-ncnn/${name}`)]
const missing = paths.filter((path) => {
    const stat = statSync(new URL(path, models), { throwIfNoEntry: false })
    return !stat?.isFile() || stat.size === 0
})

if (missing.length) {
    console.error(
        `Missing or empty Vulkan OCR resources:\n${missing.join('\n')}\nSee app/tools/chat-ocr/README.md for staging instructions.`,
    )
    process.exitCode = 1
}
