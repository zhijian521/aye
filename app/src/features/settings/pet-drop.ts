import type { PetDrop } from '../../contracts/pet'
import { AttachmentError, readAttachment } from '../../shared/read-attachment'

export async function readPetDrop(transfer: DataTransfer): Promise<PetDrop> {
    try {
        if (transfer.files.length > 1) return { kind: 'error', reason: 'limit' }
        if (transfer.files.length) return { kind: 'file', file: await readAttachment(transfer.files[0]) }
        if (transfer.types.includes('Files')) return { kind: 'error', reason: 'read' }
        const text = transfer.getData('text/plain')
        if (!text.trim() || text.includes('\0')) return { kind: 'error', reason: 'unsupported' }
        if (text.length > 65536 || new TextEncoder().encode(text).length > 65536)
            return { kind: 'error', reason: 'limit' }
        return { kind: 'plain', text }
    } catch (error) {
        return { kind: 'error', reason: error instanceof AttachmentError ? error.reason : 'read' }
    }
}
