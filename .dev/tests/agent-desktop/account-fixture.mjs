import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'

const accounts = {
    primary: { id: 'desktop-primary', username: 'primary', nickname: '验收账号甲', role: 'member' },
    secondary: { id: 'desktop-secondary', username: 'secondary', nickname: '验收账号乙', role: 'member' },
}
export const fixturePassword = 'desktop-local-fixture'

export function accountFixture() {
    const sessions = new Map()
    const events = []
    const errors = []
    const server = createServer(async (request, response) => {
        const send = (status, value) =>
            response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
        try {
            const route = new URL(request.url, 'http://127.0.0.1').pathname
            const token = request.headers.authorization?.slice('Bearer '.length)
            if (route === '/api/v1/health') {
                assert.equal(request.method, 'GET')
                assert.equal(token, undefined)
                return send(200, { status: 'ready', service: 'aye', apiVersion: 1 })
            }
            if (route === '/api/v1/login') {
                assert.equal(request.method, 'POST')
                assert.equal(token, undefined)
                const chunks = []
                for await (const chunk of request) chunks.push(chunk)
                const input = JSON.parse(Buffer.concat(chunks).toString())
                const user = Object.hasOwn(accounts, input.username) ? accounts[input.username] : undefined
                if (!user || input.password !== fixturePassword) return send(401, { code: 'sign_in_required' })
                const next = randomBytes(32).toString('base64url')
                sessions.set(next, user)
                events.push(['login', user.id])
                return send(200, { user, token: next, rolling: false })
            }
            const user = sessions.get(token)
            if (!user) {
                if (token && route === '/api/v1/logout') errors.push(new Error('Unexpected logout credential'))
                return send(401, { code: 'sign_in_required' })
            }
            if (route === '/api/v1/logout') {
                assert.equal(request.method, 'POST')
                sessions.delete(token)
                events.push(['logout', user.id])
                return send(200, { ok: true })
            }
            if (route === '/api/v1/me') return send(200, { user, rolling: false })
            // Cloud modules may probe capabilities after login. All fixture data remains local.
            return send(404, { code: 'not_found' })
        } catch (error) {
            errors.push(error)
            return send(500, { code: 'fixture_error' })
        }
    })
    return { server, events, errors }
}
