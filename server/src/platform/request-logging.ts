import type { FastifyInstance, FastifyRequest } from 'fastify'

// Do not serialize user input, raw URLs, request/response headers, or whole errors.
export function failureCode(error: unknown) {
    const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
    return typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? code : 'internal'
}

export function routeName(request: FastifyRequest) {
    return request.is404 ? 'unmatched' : (request.routeOptions.url ?? 'unmatched')
}

export function registerRequestLogging(app: FastifyInstance) {
    app.addHook('onRequest', async (request, reply) => {
        reply.header('X-Request-Id', request.id)
    })
    app.addHook('onResponse', async (request, reply) => {
        const entry = {
            route: routeName(request),
            method: request.method,
            status: reply.statusCode,
            durationMs: Math.round(reply.elapsedTime),
        }
        if (reply.statusCode >= 500) request.log.error(entry, 'request completed')
        else if (reply.statusCode === 429) request.log.warn(entry, 'request rate limited')
        else request.log.info(entry, 'request completed')
    })
}
