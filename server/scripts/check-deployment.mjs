import { pathToFileURL } from 'node:url'

async function check(label, origin, request) {
    const url = new URL('/api/v1/health', origin)
    try {
        const reply = await request(url, { redirect: 'error', signal: AbortSignal.timeout(10_000) })
        if (!reply.ok) return { label, url: url.href, ok: false, detail: `HTTP ${reply.status}` }
        const content = await reply.json()
        if (content?.service === 'aye' && content.apiVersion === 1 && content.status === 'ready') {
            return { label, url: url.href, ok: true, detail: 'ready' }
        }
        return { label, url: url.href, ok: false, detail: '不是 Aye 就绪响应' }
    } catch (error) {
        const code = error?.cause?.code ?? error?.name
        const detail = typeof code === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(code) ? code : 'network error'
        return { label, url: url.href, ok: false, detail }
    }
}

export async function checkDeployment(port, publicOrigin, request = fetch) {
    if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error('PORT 必须是 1–65535 的整数。')
    const targets = [['本机 Node', `http://127.0.0.1:${Number(port)}`]]
    if (publicOrigin !== undefined) {
        const url = URL.parse(publicOrigin)
        if (
            !url ||
            url.protocol !== 'https:' ||
            url.username ||
            url.password ||
            url.pathname !== '/' ||
            url.search ||
            url.hash
        )
            throw new Error('公网地址须为 HTTPS 根地址（不带路径、账号或查询参数）。')
        targets.push(['公网反代', url.origin])
    }
    return Promise.all(targets.map(([label, origin]) => check(label, origin, request)))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        const results = await checkDeployment(process.env.PORT ?? '3100', process.argv[2])
        for (const { label, url, ok, detail } of results)
            console.log(`${ok ? 'OK' : 'FAIL'} ${label} ${url} — ${detail}`)
        if (results.some(({ ok }) => !ok)) process.exitCode = 1
        if (results[0].ok && results[1]?.detail === 'HTTP 502')
            console.error('本机正常、公网 502：检查宝塔项目端口和 Nginx 上游是否指向同一地址。')
    } catch (error) {
        console.error(error instanceof Error ? error.message : '部署检查失败。')
        process.exitCode = 1
    }
}
