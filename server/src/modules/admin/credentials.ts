import { randomUUID } from 'node:crypto'
import type { Pool } from 'mysql2/promise'
import { audit, rows, transaction } from '../../db.js'
import { hashPassword } from '../../security.js'

export async function createAdmin(db: Pool, user: string, password: string) {
    const hash = await hashPassword(password)
    const id = randomUUID()
    await transaction(db, async (c) => {
        await c.execute("INSERT INTO aye_users(id,username,nickname,role,password_hash) VALUES(?,?,?,'admin',?)", [
            id,
            user,
            user,
            hash,
        ])
        await c.execute('INSERT INTO aye_workspaces(id,owner_id) VALUES(?,?)', [randomUUID(), id])
        await audit(c, id, 'admin.create', id)
    })
}

export async function resetAdminPassword(db: Pool, user: string, password: string) {
    const hash = await hashPassword(password)
    await transaction(db, async (c) => {
        const [admin] = await rows(c, "SELECT id FROM aye_users WHERE username=? AND role='admin' FOR UPDATE", [user])
        if (!admin) throw new Error('Admin not found')
        await c.execute('UPDATE aye_users SET password_hash=? WHERE id=?', [hash, admin.id])
        await c.execute('DELETE FROM aye_sessions WHERE user_id=?', [admin.id])
        await audit(c, admin.id, 'admin.reset', admin.id)
    })
}
