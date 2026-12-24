export class AttachmentError extends Error {
    constructor(readonly reason: 'unsupported' | 'limit' | 'read') {
        super(reason)
    }
}

export async function readAttachment(file: File) {
    const name = file.name
    if (!file.size || !name.trim() || /[\\/:\x00-\x1f\x7f]/.test(name)) throw new AttachmentError('unsupported')
    if (name.length > 180) throw new AttachmentError('limit')
    if (/\.(?:png|jpe?g)$/i.test(name)) {
        if (file.size > 1024 * 1024) throw new AttachmentError('limit')
        if (!['image/png', 'image/jpeg'].includes(file.type)) throw new AttachmentError('unsupported')
        const bitmap = await createImageBitmap(file).catch((error) => {
            throw new AttachmentError(error.name === 'InvalidStateError' ? 'unsupported' : 'read')
        })
        const area = bitmap.width * bitmap.height
        bitmap.close()
        if (area > 4194304) throw new AttachmentError('limit')
        const data = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(String(reader.result))
            reader.onerror = () => reject(new AttachmentError('read'))
            reader.readAsDataURL(file)
        })
        return { kind: 'image' as const, name, data }
    }
    if (!/\.(?:txt|md|json|csv|log|ts|js|css|html|xml|py|rs|vue|yaml|yml)$/i.test(name))
        throw new AttachmentError('unsupported')
    if (file.size > 65536) throw new AttachmentError('limit')
    const buffer = await file.arrayBuffer()
    try {
        const data = new TextDecoder('utf-8', { fatal: true }).decode(buffer)
        if (!data || data.includes('\0')) throw new AttachmentError('unsupported')
        return { kind: 'text' as const, name, data }
    } catch {
        throw new AttachmentError('unsupported')
    }
}
