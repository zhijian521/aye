import type { Pool } from 'mysql2/promise'

export async function pruneNoteBodies(db: Pool) {
    await db.execute(
        'DELETE FROM aye_note_bodies WHERE referenced=FALSE AND retained_at<CURRENT_TIMESTAMP-INTERVAL 1 DAY ORDER BY retained_at LIMIT 500',
    )
}
