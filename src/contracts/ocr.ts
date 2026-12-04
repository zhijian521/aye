export type OcrLanguage = 'zh-Hans-CN' | 'en-US'
export interface OcrLine {
  id: string
  text: string
  bounds?: { x: number; y: number; width: number; height: number }
}
export interface OcrResult {
  engine: string
  language: string
  width: number
  height: number
  lines: OcrLine[]
}
export interface OcrEngine {
  recognize(bytes: Uint8Array, language: OcrLanguage): Promise<OcrResult>
}
