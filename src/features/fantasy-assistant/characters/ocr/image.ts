import type { OcrEngine } from '../../../../contracts/ocr'
import { lifeSkillIcons, storySkillIcons } from '../../game-asset-catalog'
import { findTiles, matchIcons } from './icon-matcher'
import { center, rowsOf, type Block } from './panels'

export async function readPixels(file: File) {
    const bitmap = await createImageBitmap(file)
    try {
        const canvas = document.createElement('canvas')
        canvas.width = bitmap.width
        canvas.height = bitmap.height
        const context = canvas.getContext('2d')!
        context.drawImage(bitmap, 0, 0)
        return context.getImageData(0, 0, canvas.width, canvas.height)
    } finally {
        bitmap.close()
    }
}

async function readFrame(image: ImageData, engine: OcrEngine) {
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    canvas.getContext('2d')!.putImageData(image, 0, 0)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve))
    if (!blob) return []
    const result = await engine.recognize(new Uint8Array(await blob.arrayBuffer()), 'zh-Hans-CN')
    return rowsOf(result.lines)
}

// 沿用原项目的亮色文字掩码，降低背包和透明底色对属性行的干扰。
export async function gearText(image: ImageData, engine: OcrEngine) {
    const filtered = new ImageData(image.width, image.height)
    for (let i = 0; i < image.data.length; i += 4) {
        const r = image.data[i],
            g = image.data[i + 1],
            b = image.data[i + 2]
        const high = Math.max(r, g, b),
            low = Math.min(r, g, b)
        const colorful =
            high >= 150 &&
            high - low >= 80 &&
            (g > r * 1.3 || (r >= 140 && g >= 140) || (b >= 140 && (r >= 140 || g >= 110)))
        const value = low >= 145 || colorful ? Math.round((255 - high) * 0.7) : 255
        filtered.data[i] = filtered.data[i + 1] = filtered.data[i + 2] = value
        filtered.data[i + 3] = 255
    }
    return readFrame(filtered, engine)
}

// 小号彩色字可能在整图里只认出数值。复读原色区域，保留整图数值用于交叉核对。
export async function readDetail(image: ImageData, block: Block, engine: OcrEngine) {
    const margin = Math.round(block.height / 6)
    const x = Math.max(0, block.x - margin),
        y = Math.max(0, block.y - margin)
    const width = Math.min(image.width - x, Math.round(block.height * 4.35))
    const height = Math.min(image.height - y, block.height + margin * 2)
    if (width < 1 || height < 1 || width > 500) return ''
    const strip = new ImageData(Math.max(410, width * 2 + 32), Math.max(145, height * 2 + 16))
    strip.data.fill(255)
    for (let v = 0; v < height * 2; v++) {
        for (let u = 0; u < width * 2; u++) {
            const source = ((y + (v >> 1)) * image.width + x + (u >> 1)) * 4
            strip.data.set(image.data.subarray(source, source + 4), ((v + 8) * strip.width + u + 16) * 4)
        }
    }
    return (await readFrame(strip, engine))
        .flat()
        .map((b) => b.text)
        .join('')
}

export async function assistSkills(image: ImageData, boxes: Block[], engine: OcrEngine) {
    const candidates = [...lifeSkillIcons, ...storySkillIcons].map(([name, url]) => ({ name, url }))
    const tiles = findTiles(image)
    const hits = await matchIcons(image, candidates, { tiles, sampleSize: 40 })
    const unrecognized: string[] = []
    // 同一列中的未知图标可读回等级供人工核对，不把它映射到相似技能。
    const others = tiles.filter(
        (box) =>
            !hits.some((h) => h.box === box) &&
            hits.some(
                (h) =>
                    Math.abs(box.width - h.box.width) < h.box.width * 0.12 &&
                    Math.abs(box.x - h.box.x) < h.box.width * 0.2,
            ),
    )
    const fields = new Map<string, string>()
    const record = (name: string, levels: Block[]) => {
        if (levels.length !== 1) return false
        if (name) fields.set(name, levels[0].text)
        else unrecognized.push(levels[0].text)
        return true
    }
    const missing = []
    for (const { name, box } of [...hits, ...others.map((box) => ({ name: '', box }))]) {
        const levels = boxes.filter(
            (b) =>
                /^\d{1,3}$/.test(b.text) &&
                Math.abs(b.x + b.width / 2 - box.x - box.width / 2) < box.width * 0.4 &&
                center(b) > box.y + box.height &&
                center(b) < box.y + box.height * 1.65,
        )
        if (!record(name, levels)) missing.push({ name, box })
    }
    // 只有一位数时整窗经常漏读。把未命中格子的内部放大，每格独立一行再识别一次。
    if (missing.length && missing.length <= 12) {
        const strip = new ImageData(180, missing.length * 96)
        strip.data.fill(255)
        missing.forEach(({ box }, index) => {
            for (let y = 0; y < 58; y++) {
                for (let x = 0; x < 140; x++) {
                    const sx = box.x + Math.floor((0.1 + x / 175) * box.width)
                    const sy = box.y + Math.floor((1.17 + y / 166) * box.height)
                    if (sx >= image.width || sy >= image.height) continue
                    const p = ((index * 96 + y + 16) * strip.width + x + 20) * 4
                    if (image.data[(sy * image.width + sx) * 4] < 93) strip.data.fill(0, p, p + 3)
                }
            }
        })
        const digits = (await readFrame(strip, engine).catch(() => [])).flat()
        missing.forEach(({ name }, i) => {
            const levels = digits.filter((b) => Math.floor(center(b) / 96) === i && /^\d{1,3}$/.test(b.text))
            record(name, levels)
        })
    }
    return { fields: [...fields].map(([name, value]) => `${name}:${value}`).join('\n'), unrecognized }
}
