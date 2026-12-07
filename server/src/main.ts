import { buildApp } from './app.js'
import { openDatabase, pruneSessions, verifySchema } from './db.js'
import { pruneNoteBodies } from './notes.js'
const db = openDatabase()
try {
  await verifySchema(db)
} catch (cause) {
  await db.end()
  throw new Error('账号数据库未就绪：检查连接配置并执行 npm run migrate', { cause })
}
const app = await buildApp(db)
let stopping = false
let cleanupTimer: ReturnType<typeof setTimeout>
let cleanup: Promise<void> = Promise.resolve()
function scheduleCleanup() {
  cleanupTimer = setTimeout(() => {
    cleanup = Promise.allSettled([pruneSessions(db), pruneNoteBodies(db)])
      .then((results) => {
        for (const result of results) if (result.status === 'rejected') throw result.reason
      })
      .catch((error: { code?: string }) =>
        console.error('Account data cleanup failed', error.code ?? 'internal'),
      )
      .finally(() => {
        if (!stopping) scheduleCleanup()
      })
  }, 60_000).unref()
}
scheduleCleanup()
app.addHook('onClose', async () => {
  stopping = true
  clearTimeout(cleanupTimer)
  await cleanup
  await db.end()
})
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void app.close())
const address = await app.listen({ host: '127.0.0.1', port: Number(process.env.PORT ?? 3100) })
console.info(`Aye API ready at ${address}`)
