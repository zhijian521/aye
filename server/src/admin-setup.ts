import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { Pool } from 'mysql2/promise'

import { audit, transaction } from './db.js'
import { hashPassword } from './security.js'

export async function migrateAccounts(db: Pool) {
  for (const migration of ['001_accounts.sql', '002_profile.sql']) {
    const sql = await readFile(new URL(`../migrations/${migration}`, import.meta.url), 'utf8')
    for (const statement of sql
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean))
      await db.query(statement)
  }
  try {
    const sql = await readFile(new URL('../migrations/003_session_expiry.sql', import.meta.url), 'utf8')
    await db.query(sql)
  } catch (error) {
    if ((error as { code?: string }).code !== 'ER_DUP_KEYNAME') throw error
  }
  const projectTodos = await readFile(new URL('../migrations/004_project_todos.sql', import.meta.url), 'utf8')
  await db.query(projectTodos)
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
