import { buildApp } from './app.js'
import { openDatabase, verifySchema } from './db.js'
import { pruneSessions } from './modules/account/maintenance.js'
import { pruneNoteBodies } from './modules/notes/maintenance.js'
import { readServerConfig } from './platform/config.js'
import { startMaintenance } from './platform/maintenance.js'
import { failureCode } from './platform/request-logging.js'

let closeDatabase: (() => Promise<void>) | undefined
let app: Awaited<ReturnType<typeof buildApp>> | undefined
let stopMaintenance: (() => Promise<void>) | undefined
let stage = 'config'
try {
    const config = readServerConfig()
    const db = openDatabase()
    closeDatabase = () => db.end()
    stage = 'database'
    await verifySchema(db)
    stage = 'application'
    app = await buildApp(db, { config, logger: { level: config.logLevel } })
    app.addHook('onClose', async () => {
        await stopMaintenance?.()
        await db.end()
    })
    stage = 'listen'
    const address = await app.listen({ host: '127.0.0.1', port: config.port })
    app.log.info({ address }, 'Aye API ready')
    stopMaintenance = startMaintenance(
        [
            { name: 'sessions.expired', run: () => pruneSessions(db) },
            { name: 'notes.unreferenced', run: () => pruneNoteBodies(db) },
        ],
        app.log,
    )
    const service = app
    for (const signal of ['SIGINT', 'SIGTERM'])
        process.once(signal, () => {
            void service.close().catch((error: unknown) => {
                service.log.error({ failure: failureCode(error) }, 'Aye API shutdown failed')
                process.exitCode = 1
            })
        })
} catch (error) {
    try {
        if (app) await app.close()
        else await closeDatabase?.()
    } catch (closeError) {
        console.error(JSON.stringify({ message: 'Aye API cleanup failed', failure: failureCode(closeError) }))
    }
    // Do not dump database errors: connection URLs and SQL details can contain secrets.
    const failure = failureCode(error)
    const hint =
        stage === 'database' && ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_KEY_DOES_NOT_EXITS'].includes(failure)
            ? 'Verify the target database and run npm run migrate before starting.'
            : undefined
    console.error(JSON.stringify({ message: 'Aye API startup failed', stage, failure, hint }))
    process.exitCode = 1
}
