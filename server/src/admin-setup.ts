import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise'

import { audit, rows, transaction } from './db.js'
import { hashPassword } from './security.js'

const migrationDirectory = new URL('../migrations/', import.meta.url)
const migrationLock = "SHA2(CONCAT('aye:schema:', DATABASE()), 256)"

async function applyMigration(connection: PoolConnection, file: string) {
  if (file === '003_session_expiry.sql') {
    // 迁移日志引入前已经建过的索引也能补记版本。
    const [existingIndex] = await rows(
      connection,
      `SELECT 1 FROM information_schema.statistics
       WHERE table_schema=DATABASE() AND table_name='aye_sessions'
         AND index_name='idx_aye_sessions_expiry' AND seq_in_index=1 AND column_name='expires_at'`,
    )
    if (existingIndex) return
  }
  const sql = (await readFile(new URL(file, migrationDirectory), 'utf8')).trim()
  // 001 是历史文件。新文件每个执行一条可重试的 DDL。
  const statements = file === '001_accounts.sql' ? sql.split(/;\s*(?:\r?\n|$)/).filter(Boolean) : [sql]
  for (const statement of statements) await connection.query(statement)
}

/** 按版本执行并记录迁移。连接级锁覆盖 MySQL 隐式提交的 DDL。 */
export async function migrateAccounts(db: Pool) {
  const files = (await readdir(migrationDirectory))
    .filter((file) => file.endsWith('.sql'))
    .map((file) => {
      const match = /^(\d{3,})_[a-z0-9_]+\.sql$/.exec(file)
      const version = Number(match?.[1])
      if (!Number.isInteger(version) || version < 1 || version > 0xffffffff)
        throw new Error(`Invalid migration filename: ${file}`)
      return { file, version }
    })
    .sort((a, b) => a.version - b.version)
  if (new Set(files.map(({ version }) => version)).size !== files.length)
    throw new Error('Duplicate migration version')

  const connection = await db.getConnection()
  let locked = false
  try {
    const [lock] = await rows<RowDataPacket & { acquired: number | null }>(
      connection,
      `SELECT GET_LOCK(${migrationLock}, 30) AS acquired`,
    )
    locked = lock.acquired === 1
    if (!locked) throw new Error('Another account migration is running')

    await connection.query(`CREATE TABLE IF NOT EXISTS aye_schema_migrations (
      version INT UNSIGNED PRIMARY KEY
    ) ENGINE=InnoDB`)
    const existing = await rows<RowDataPacket & { version: number }>(
      connection,
      'SELECT version FROM aye_schema_migrations',
    )
    const applied = new Set(existing.map(({ version }) => version))
    for (const { file, version } of files) {
      if (applied.has(version)) continue
      await applyMigration(connection, file)
      await connection.execute('INSERT INTO aye_schema_migrations(version) VALUES(?)', [version])
    }
  } finally {
    try {
      if (locked) await connection.query(`SELECT RELEASE_LOCK(${migrationLock})`)
    } catch (error) {
      connection.destroy()
      throw error
    } finally {
      connection.release()
    }
  }
}

export async function createAdmin(db: Pool, user: string, password: string) {
  const hash = await hashPassword(password)
  const id = randomUUID()
  await transaction(db, async (c) => {
    await c.execute(
      "INSERT INTO aye_users(id,username,nickname,role,password_hash) VALUES(?,?,?,'admin',?)",
      [id, user, user, hash],
    )
    await c.execute('INSERT INTO aye_workspaces(id,owner_id) VALUES(?,?)', [randomUUID(), id])
    await audit(c, id, 'admin.create', id)
  })
}
