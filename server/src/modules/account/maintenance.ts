import type { Pool } from 'mysql2/promise'

export async function pruneSessions(db: Pool) {
    await db.execute('DELETE FROM aye_sessions WHERE expires_at<=UTC_TIMESTAMP() ORDER BY expires_at LIMIT 500')
}
