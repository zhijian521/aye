import { onBeforeUnmount, ref, shallowRef } from 'vue'

import type { OcrEngine, OcrLanguage, OcrResult } from '../../../contracts/ocr'

export const maxScreenshotBytes = 8 * 1024 * 1024
const timeoutMs = 20_000
const errors: Readonly<Record<string, string>> = {
    unsupported: '当前平台未提供离线 OCR。仍可粘贴文字试用匹配。',
    'invalid-image': '无法读取这张图片，请使用有效的 PNG 或 JPEG。',
    'image-too-large': '图片超出文件或像素上限，请先裁剪后重试。',
    'language-unavailable': '系统没有对应的 OCR 语言能力。可在 Windows 语言设置中安装，或换用其他可用语言。',
    busy: '上一张图片仍在识别，请稍后再试。',
    'vulkan-unavailable': 'Vulkan OCR 暂不可用，请检查显卡驱动和识别资源。',
}

export function useScreenshotOcr<T extends OcrResult = OcrResult>(
    getEngine: () => OcrEngine | undefined,
    process?: (response: OcrResult, file: File, engine: OcrEngine) => Promise<T>,
) {
    const file = shallowRef<File | null>(null)
    const result = shallowRef<T | OcrResult>()
    const busy = ref(false)
    const message = ref('')
    let run = 0
    let timer: ReturnType<typeof setTimeout> | undefined

    function invalidate() {
        run += 1
        busy.value = false
        clearTimeout(timer)
    }

    function choose(selected: File | null) {
        invalidate()
        file.value = selected
        result.value = undefined
        message.value = ''
    }

    async function recognize(language: OcrLanguage) {
        const input = file.value
        const engine = getEngine()
        if (!engine || !input || busy.value) return
        if (input.size > maxScreenshotBytes) {
            message.value = errors['image-too-large']
            return
        }
        const request = ++run
        busy.value = true
        result.value = undefined
        message.value = ''
        timer = setTimeout(() => {
            invalidate()
            message.value = '等待超时，已停止接收结果。可以稍后重试。'
        }, timeoutMs)
        try {
            const bytes = new Uint8Array(await input.arrayBuffer())
            if (request !== run) return
            const response = await engine.recognize(bytes, language)
            if (request !== run) return
            const output = process ? await process(response, input, engine) : response
            if (request === run) result.value = output
        } catch (error) {
            if (request === run) {
                const code = typeof error === 'string' ? error : ''
                message.value = errors[code] ?? '识别失败，请换一张图片后重试。'
            }
        } finally {
            if (request === run) invalidate()
        }
    }

    function cancel() {
        invalidate()
        message.value = '已停止等待，不使用这次识别结果。'
    }

    onBeforeUnmount(invalidate)
    return { file, result, busy, message, choose, recognize, cancel }
}
