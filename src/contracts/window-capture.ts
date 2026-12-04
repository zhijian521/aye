import type { OcrResult } from './ocr'

export interface CaptureOffer { id: number; title: string }
export interface WindowCapture {
  list(): Promise<CaptureOffer[]>
  start(offer: number): Promise<number>
  read(session: number): Promise<OcrResult>
  stop(session: number): Promise<void>
}
