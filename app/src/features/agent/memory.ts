import type { MemoryGrant } from '../../contracts/agent-memory'

export interface MemoryAccess {
    show(text?: string): void
    take(): MemoryGrant | undefined
}
