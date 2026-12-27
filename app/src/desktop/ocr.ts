import { invoke } from '@tauri-apps/api/core'

import type { OcrEngine } from '../contracts/ocr'

export const desktopOcr: OcrEngine = {
    recognize(bytes, language) {
        return invoke('recognize_screenshot', bytes, { headers: { 'x-aye-ocr-language': language } })
    },
}
