import type { FastifyInstance } from 'fastify'
import { routeName } from './request-logging.js'

// Process-local counters only. Never collect usernames, payloads, tokens, IPs or query strings.
export function registerActivity(app: FastifyInstance) {
    const startedAt = new Date().toISOString()
    const sync = Object.fromEntries(
        ['project-todos', 'habits', 'notes', 'bookmarks', 'agent'].map((name) => [name, { requests: 0, failed: 0 }]),
    )
    let requests = 0,
        errors = 0,
        duration = 0,
        loginFailures = 0
    const incidents: { at: string; kind: string; status: number }[] = []
    app.addHook('onResponse', async (req, reply) => {
        const path = routeName(req)
        const status = reply.statusCode
        requests++
        duration += reply.elapsedTime
        const module = path.split('/')[3]
        const group = Object.hasOwn(sync, module) ? sync[module] : undefined
        if (group) {
            group.requests++
            if (status >= 400) group.failed++
        }
        if (status >= 500) errors++
        const login = path === '/api/v1/login' && status >= 400
        if (login) loginFailures++
        if (login || status >= 500 || (group && status >= 400)) {
            incidents.unshift({
                at: new Date().toISOString(),
                kind: login ? 'login' : group ? module : 'service',
                status,
            })
            incidents.length = Math.min(incidents.length, 10)
        }
    })
    return () => ({
        startedAt,
        requests,
        errors,
        loginFailures,
        meanMs: requests ? Math.round(duration / requests) : null,
        sync,
        incidents,
    })
}
