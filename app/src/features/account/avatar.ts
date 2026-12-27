import { t } from '../../localization'
// 与服务端头像协议一致：居中裁切为 96×96，丢弃透明通道及原文件元数据。
export async function prepareAvatar(file: File) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 4 * 1024 * 1024) {
        throw new Error(t('account.avatarInvalid'))
    }
    const bitmap = await createImageBitmap(file).catch(() => {
        throw new Error(t('account.avatarReadFailed'))
    })
    try {
        const canvas = document.createElement('canvas')
        const side = 96
        canvas.width = canvas.height = side
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error(t('account.avatarUnsupported'))
        const crop = Math.min(bitmap.width, bitmap.height)
        ctx.fillStyle = '#d3d5d3'
        ctx.fillRect(0, 0, side, side)
        ctx.drawImage(bitmap, (bitmap.width - crop) / 2, (bitmap.height - crop) / 2, crop, crop, 0, 0, side, side)
        const { data } = ctx.getImageData(0, 0, side, side)
        const rgb = new Uint8Array(side * side * 3)
        for (let i = 0; i < side * side; i++) rgb.set(data.subarray(i * 4, i * 4 + 3), i * 3)
        return { pixels: btoa(String.fromCharCode(...rgb)), preview: canvas.toDataURL('image/png') }
    } finally {
        bitmap.close()
    }
}
