import { openDatabase, verifySchema } from './db.js'
import { backfillTodoStreams } from './modules/project-todos/changes.js'
import { createAdmin, resetAdminPassword } from './modules/admin/credentials.js'
import { migrateDatabase } from './platform/migrations.js'
import { password, username } from './security.js'

const [action, name] = process.argv.slice(2)
const db = openDatabase()
try {
    if (action === 'migrate') {
        await migrateDatabase(db)
        console.info('Database schema ready')
    } else if (action === 'backfill-todos') {
        await verifySchema(db)
        console.info('Todo streams checked:', await backfillTodoStreams(db))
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
        const run = action === 'create' ? createAdmin : resetAdminPassword
        await run(db, user, pass)
        console.info('Admin operation complete')
    } else throw new Error('Unknown operation')
} catch {
    console.error('Operation failed. Check configuration, schema, permissions and input.')
    process.exitCode = 1
} finally {
    await db.end()
}
