import { createAdmin, migrateAccounts } from './admin-setup.js'
import { openDatabase, rows, transaction, audit } from './db.js'
import { hashPassword, username, password } from './security.js'
const [action, name] = process.argv.slice(2)
const db = openDatabase()
try {
  if (action === 'migrate') {
    await migrateAccounts(db)
    console.info('Account schema ready')
  } else if (action === 'create' || action === 'reset') {
    const user = username.parse(name)
    if (process.stdin.isTTY)
      throw new Error('Pipe the password via hidden prompt / stdin; never put it in a command argument')
    let input = ''
    for await (const chunk of process.stdin) {
      input += chunk
      if (input.length > 512) throw new Error('Password too long')
    }
    const pass = password.parse(input.replace(/\r?\n$/, ''))
    if (action === 'create') {
      await createAdmin(db, user, pass)
    } else {
      const hash = await hashPassword(pass)
      await transaction(db, async (c) => {
        const [a] = await rows(c, "SELECT id FROM aye_users WHERE username=? AND role='admin' FOR UPDATE", [
          user,
        ])
        if (!a) throw new Error('Admin not found')
        await c.execute('UPDATE aye_users SET password_hash=? WHERE id=?', [hash, a.id])
        await c.execute('DELETE FROM aye_sessions WHERE user_id=?', [a.id])
        await audit(c, a.id, 'admin.reset', a.id)
      })
    }
    console.info('Admin operation complete')
  } else throw new Error('Unknown operation')
} catch {
  console.error('Operation failed. Check configuration, schema, permissions and input.')
  process.exitCode = 1
} finally {
  await db.end()
}
