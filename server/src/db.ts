import { isIP } from 'node:net'
import { readFileSync } from 'node:fs'
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from 'mysql2/promise'
import { z } from 'zod'

const config = z.object({
    MYSQL_HOST: z.string().min(1),
    MYSQL_PORT: z.coerce.number().int().min(1).max(65535).default(3306),
    MYSQL_DATABASE: z.string().min(1),
    MYSQL_USER: z.string().min(1),
    MYSQL_PASSWORD: z.string().min(1),
    MYSQL_TLS: z.enum(['true', 'false']).default('true'),
    MYSQL_CA_FILE: z.string().optional(),
    MYSQL_DEV_SKIP_CERT_VERIFY: z.enum(['true', 'false']).default('false'),
    NODE_ENV: z.string().optional(),
})

export function openDatabase(settings = process.env) {
    const env = config.parse(settings)
    const tls = env.MYSQL_TLS === 'true'
    const skipVerify = env.MYSQL_DEV_SKIP_CERT_VERIFY === 'true'
    if (skipVerify && (env.NODE_ENV !== 'development' || !tls))
        throw new Error('Skipping certificate verification requires development mode and MySQL TLS')
    if (!tls && !['localhost', '127.0.0.1', '::1'].includes(env.MYSQL_HOST))
        throw new Error('Remote MySQL requires TLS or a loopback SSH tunnel')
    if (tls && !skipVerify && isIP(env.MYSQL_HOST))
        throw new Error('Verified MySQL TLS requires a DNS hostname matching the certificate')
    return mysql.createPool({
        host: env.MYSQL_HOST,
        port: env.MYSQL_PORT,
        user: env.MYSQL_USER,
        password: env.MYSQL_PASSWORD,
        database: env.MYSQL_DATABASE,
        ssl: tls
            ? {
                  rejectUnauthorized: !skipVerify,
                  verifyIdentity: !skipVerify,
                  ca: !skipVerify && env.MYSQL_CA_FILE ? readFileSync(env.MYSQL_CA_FILE) : undefined,
              }
            : undefined,
        charset: 'utf8mb4',
        dateStrings: true,
        connectionLimit: 8,
        queueLimit: 32,
        connectTimeout: 8000,
        multipleStatements: false,
    })
}
export async function rows<T extends RowDataPacket = RowDataPacket>(
    db: Pool | PoolConnection,
    sql: string,
    params: (string | number)[] = [],
) {
    const [result] = await db.execute<T[]>(sql, params)
    return result
}
export async function transaction<T>(
    db: Pool,
    fn: (c: PoolConnection) => Promise<T>,
    isolation?: 'READ COMMITTED' | 'REPEATABLE READ',
) {
    const c = await db.getConnection()
    try {
        if (isolation) await c.query(`SET TRANSACTION ISOLATION LEVEL ${isolation}`)
        await c.beginTransaction()
        const result = await fn(c)
        await c.commit()
        return result
    } catch (err) {
        await c.rollback()
        throw err
    } finally {
        c.release()
    }
}
export const audit = (c: PoolConnection, actor: string, action: string, target: string) =>
    c.execute('INSERT INTO aye_audit(actor_id,action,target) VALUES(?,?,?)', [actor, action, target])

export async function verifySchema(db: Pool) {
    for (const sql of [
        'SELECT id FROM aye_users LIMIT 0',
        'SELECT id FROM aye_invites LIMIT 0',
        'SELECT id FROM aye_workspaces LIMIT 0',
        'SELECT id FROM aye_audit LIMIT 0',
        'SELECT image FROM aye_user_avatars LIMIT 0',
        'SELECT expires_at FROM aye_sessions FORCE INDEX (idx_aye_sessions_expiry) LIMIT 0',
        'SELECT owner_id,seq,record_key,entry FROM aye_todo_changes LIMIT 0',
        'SELECT owner_id,operation,digest,receipt FROM aye_todo_receipts LIMIT 0',
        'SELECT owner_id,revision,projects FROM aye_project_todos LIMIT 0',
        'SELECT owner_id,id,task_id,completed_on,project_id,project_title,title,description,snapshot,archived_at,restored_at FROM aye_project_todo_archive LIMIT 0',
        'SELECT owner_id,device,seq FROM aye_fantasy_devices LIMIT 0',
        'SELECT owner_id,seq,operation,digest,payload,created_at FROM aye_fantasy_changes LIMIT 0',
        'SELECT owner_id,record_key,kind,seq,payload FROM aye_fantasy_records LIMIT 0',
        'SELECT owner_id,revision,rules FROM aye_reminders LIMIT 0',
        'SELECT owner_id,revision,habits FROM aye_habits LIMIT 0',
        'SELECT owner_id,habit_id,record_id,revision,payload FROM aye_habit_items LIMIT 0',
        'SELECT owner_id,revision,entries FROM aye_note_catalogs LIMIT 0',
        'SELECT owner_id,hash,markdown,bytes,referenced,retained_at FROM aye_note_bodies LIMIT 0',
        'SELECT owner_id,id,title,url,created_at,deleted,folder_path FROM aye_bookmarks LIMIT 0',
        'SELECT owner_id,bookmark_ids FROM aye_bookmark_orders LIMIT 0',
        'SELECT owner_id,revision,shortcut_ids,preferences FROM aye_home_shortcuts LIMIT 0',
        'SELECT owner_id,revision,providers FROM aye_agent_providers LIMIT 0',
    ])
        await db.query(sql)
}
