import type { FastifyBaseLogger } from 'fastify'
import { failureCode } from './request-logging.js'

export interface MaintenanceTask {
    name: string
    run: () => Promise<unknown>
}

export function startMaintenance(tasks: MaintenanceTask[], logger: FastifyBaseLogger, interval = 60_000) {
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    let running = Promise.resolve()
    function schedule() {
        timer = setTimeout(() => {
            running = Promise.all(
                tasks.map(async ({ name, run }) => {
                    try {
                        await run()
                    } catch (error) {
                        logger.error({ task: name, failure: failureCode(error) }, 'maintenance failed')
                    }
                }),
            ).then(() => {
                if (!stopped) schedule()
            })
        }, interval).unref()
    }
    schedule()
    return async () => {
        stopped = true
        clearTimeout(timer)
        await running
    }
}
