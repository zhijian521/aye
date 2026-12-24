import { crc32, deflateSync } from 'node:zlib'
import { z } from 'zod'

// 只接收固定尺寸的 RGB 像素，不保存原文件、EXIF、外链或客户端提供的图片容器。
const side = 96
const stride = side * 3
export const profileInput = z
    .object({
        nickname: z.string().trim().min(1).max(80),
        // 未提供则保留，null 表示恢复默认头像。
        avatarRgb: z
            .string()
            .length((side * stride * 4) / 3)
            .regex(/^[A-Za-z0-9+/]+$/)
            .nullable()
            .optional(),
    })
    .strict()

function chunk(type: string, data: Buffer) {
    const bytes = Buffer.concat([Buffer.from(type), data])
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const checksum = Buffer.alloc(4)
    checksum.writeUInt32BE(crc32(bytes))
    return Buffer.concat([length, bytes, checksum])
}

export function avatarPng(rgb: string) {
    const pixels = Buffer.from(rgb, 'base64')
    const lines = Buffer.alloc(side * (stride + 1))
    for (let y = 0; y < side; y++) pixels.copy(lines, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
    const header = Buffer.alloc(13)
    header.writeUInt32BE(side, 0)
    header.writeUInt32BE(side, 4)
    header[8] = 8
    header[9] = 2
    const png = Buffer.concat([
        Buffer.from('89504e470d0a1a0a', 'hex'),
        chunk('IHDR', header),
        chunk('IDAT', deflateSync(lines)),
        chunk('IEND', Buffer.alloc(0)),
    ])
    return `data:image/png;base64,${png.toString('base64')}`
}
