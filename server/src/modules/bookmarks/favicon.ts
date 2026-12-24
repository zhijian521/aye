import { Resolver } from 'node:dns/promises'
import { get } from 'node:https'
import { isIP } from 'node:net'

const maxIconBytes = 64 * 1024
const maxPageBytes = 256 * 1024
const maxRedirects = 3
const maxAddresses = 4
const dohBootstrapAddresses = ['8.8.8.8', '8.8.4.4']
const resolver = new Resolver({ timeout: 1500, tries: 1 })
const siteIconPaths = new Map([['outlook.live.com', '/mail/favicon.ico']])
const sitePages = new Map([['search.google.com', '/search-console/about']])

interface FetchedResource {
    url: URL
    contentType: string
    bytes: Buffer
}

export function iconHostname(value: string) {
    return (
        value.length <= 253 &&
        /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z][a-z0-9-]*[a-z0-9]|[a-z]{2,})$/i.test(value) &&
        !/\.(?:localhost|local|internal|lan|test|invalid|example|onion)$/i.test(value)
    )
}

function publicAddress(address: string) {
    if (address.includes('%')) return false
    const family = isIP(address)
    if (family === 6) {
        const [first, second] = address.split(':').map((part) => Number.parseInt(part || '0', 16))
        return (
            first >= 0x2000 &&
            first < 0x4000 &&
            !(first === 0x2001 && (second < 0x200 || second === 0xdb8)) &&
            first !== 0x2002 &&
            !(first === 0x3fff && second < 0x1000)
        )
    }
    if (family !== 4) return false
    const [a, b, c] = address.split('.').map(Number)
    return (
        a > 0 &&
        a < 224 &&
        a !== 10 &&
        a !== 127 &&
        !(a === 100 && b >= 64 && b <= 127) &&
        !(a === 169 && b === 254) &&
        !(a === 172 && b >= 16 && b <= 31) &&
        !(a === 192 && (b === 168 || (b === 0 && c <= 2) || (b === 88 && c === 99))) &&
        !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) &&
        !(a === 203 && b === 0 && c === 113)
    )
}

function parsePublicDnsAnswers(data: unknown, type: 1 | 28) {
    const response = data as { Answer?: unknown; Status?: unknown } | null
    if (response?.Status !== 0 || !Array.isArray(response.Answer)) return
    return response.Answer.flatMap((answer: { type?: unknown; data?: unknown } | null) =>
        answer?.type === type &&
        typeof answer.data === 'string' &&
        isIP(answer.data) === (type === 1 ? 4 : 6) &&
        publicAddress(answer.data)
            ? [answer.data]
            : [],
    )
}

export function publicDnsAnswers(data: unknown, type: 1 | 28) {
    return parsePublicDnsAnswers(data, type) ?? []
}

async function resolveDoh(host: string, type: 1 | 28, signal: AbortSignal) {
    const url = new URL('https://dns.google/resolve')
    url.searchParams.set('name', host)
    url.searchParams.set('type', String(type))
    for (const address of dohBootstrapAddresses) {
        const resource = await fetchAtAddress(url, address, 16 * 1024, signal)
        if (!resource || 'redirect' in resource) continue
        try {
            const answers = parsePublicDnsAnswers(JSON.parse(resource.bytes.toString('utf8')), type)
            if (answers) return answers
        } catch {
            continue
        }
    }
    return []
}

function createIconRequest(useDoh: boolean) {
    const addresses = new Map<string, Promise<string[]>>()
    const signal = AbortSignal.timeout(11_000)
    return {
        signal,
        resolve(host: string) {
            const cached = addresses.get(host)
            if (cached) return cached
            const results = useDoh
                ? [resolveDoh(host, 1, signal), resolveDoh(host, 28, signal)]
                : [resolver.resolve4(host), resolver.resolve6(host)]
            const lookup = Promise.allSettled(results).then((answers) =>
                [...new Set(answers.flatMap((answer) => (answer.status === 'fulfilled' ? answer.value : [])))]
                    .filter(publicAddress)
                    .slice(0, maxAddresses),
            )
            addresses.set(host, lookup)
            return lookup
        },
    }
}

type IconRequest = ReturnType<typeof createIconRequest>

interface RedirectedResource {
    redirect: URL
}

async function fetchAtAddress(
    url: URL,
    address: string,
    maxBytes: number,
    signal: AbortSignal,
): Promise<FetchedResource | RedirectedResource | null> {
    return new Promise((resolve) => {
        let settled = false
        const finish = (result: FetchedResource | RedirectedResource | null) => {
            if (settled) return
            settled = true
            resolve(result)
        }
        const request = get(
            {
                hostname: address,
                servername: url.hostname,
                headers: {
                    Host: url.hostname,
                    Accept: 'image/*,text/html,application/manifest+json;q=0.8,application/json;q=0.6',
                    'Accept-Encoding': 'identity',
                    'User-Agent': 'Aye bookmark icon fetcher/1.0',
                },
                path: `${url.pathname}${url.search}`,
                signal: AbortSignal.any([signal, AbortSignal.timeout(2500)]),
            },
            (response) => {
                const status = response.statusCode ?? 0
                if ([301, 302, 303, 307, 308].includes(status)) {
                    const location = response.headers.location
                    response.destroy()
                    if (!location) return finish(null)
                    try {
                        return finish({ redirect: new URL(location, url) })
                    } catch {
                        return finish(null)
                    }
                }
                if (status !== 200 || Number(response.headers['content-length']) > maxBytes) {
                    response.destroy()
                    finish(null)
                    return
                }
                const chunks: Buffer[] = []
                let length = 0
                response.on('data', (chunk: Buffer) => {
                    length += chunk.length
                    if (length > maxBytes) {
                        response.destroy()
                        finish(null)
                    } else chunks.push(chunk)
                })
                response.on('error', () => finish(null))
                response.on('aborted', () => finish(null))
                response.on('end', () =>
                    finish({
                        url,
                        contentType: String(response.headers['content-type'] ?? ''),
                        bytes: Buffer.concat(chunks),
                    }),
                )
            },
        )
        request.on('error', () => finish(null))
    })
}

async function fetchResource(
    request: IconRequest,
    url: URL,
    maxBytes: number,
    redirects = 0,
): Promise<FetchedResource | null> {
    if (
        request.signal.aborted ||
        url.protocol !== 'https:' ||
        url.port ||
        url.username ||
        url.password ||
        !iconHostname(url.hostname)
    )
        return null
    for (const address of await request.resolve(url.hostname)) {
        if (request.signal.aborted) return null
        const resource = await fetchAtAddress(url, address, maxBytes, request.signal)
        if (!resource) continue
        if ('redirect' in resource) {
            if (redirects >= maxRedirects) return null
            return fetchResource(request, resource.redirect, maxBytes, redirects + 1)
        }
        return resource
    }
    return null
}

function imageType(bytes: Buffer) {
    if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png'
    if (bytes.subarray(0, 4).equals(Buffer.from([0, 0, 1, 0]))) return 'x-icon'
    if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return 'jpeg'
    if (/^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6))) return 'gif'
    if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp'
    if (bytes.subarray(0, 2).toString('ascii') === 'BM') return 'bmp'
    if (bytes.toString('ascii', 4, 12) === 'ftypavif' || bytes.toString('ascii', 4, 12) === 'ftypavis') return 'avif'
    if (
        /<svg(?:\s|>)/i.test(
            bytes
                .toString('utf8')
                .replace(/^\uFEFF/, '')
                .trimStart()
                .slice(0, 1024),
        )
    )
        return 'svg+xml'
}

function iconData(resource: FetchedResource | null) {
    if (!resource) return null
    const type = imageType(resource.bytes)
    return type ? `data:image/${type};base64,${resource.bytes.toString('base64')}` : null
}

function attribute(tag: string, name: string) {
    const value = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))
    return (value?.[1] ?? value?.[2] ?? value?.[3])?.replace(/&amp;/gi, '&')
}

function pageBaseUrl(html: string, pageUrl: URL) {
    const baseTag = html.match(/<base\b[^>]*>/i)?.[0]
    const baseHref = baseTag && attribute(baseTag, 'href')
    return (baseHref && URL.parse(baseHref, pageUrl)) || pageUrl
}

function declaredIcons(html: string, baseUrl: URL) {
    const candidates: Array<{ priority: number; url: URL }> = []

    for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
        const rel = attribute(match[0], 'rel')?.toLowerCase().split(/\s+/) ?? []
        if (!rel.some((value) => value === 'icon' || value === 'apple-touch-icon')) continue
        const href = attribute(match[0], 'href')
        if (!href) continue
        try {
            const url = new URL(href, baseUrl)
            if (url.protocol !== 'https:' || (url.port && url.port !== '443')) continue
            candidates.push({ priority: rel.includes('apple-touch-icon') ? 0 : 1, url })
        } catch {
            continue
        }
    }

    return candidates
        .sort((a, b) => a.priority - b.priority)
        .slice(0, 8)
        .map(({ url }) => url)
}

function declaredManifest(html: string, pageUrl: URL) {
    for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
        const rel = attribute(match[0], 'rel')?.toLowerCase().split(/\s+/) ?? []
        if (!rel.includes('manifest')) continue
        const href = attribute(match[0], 'href')
        if (!href) continue
        try {
            const url = new URL(href, pageUrl)
            if (url.protocol === 'https:' && (!url.port || url.port === '443')) return url
        } catch {
            continue
        }
    }
}

function manifestIcons(resource: FetchedResource | null) {
    if (
        !resource ||
        !/^(?:application\/manifest\+json|application\/json|text\/json)(?:;|$)/i.test(resource.contentType)
    )
        return []
    try {
        const manifest = JSON.parse(resource.bytes.toString('utf8')) as { icons?: unknown }
        if (!Array.isArray(manifest.icons)) return []
        return manifest.icons
            .flatMap((entry) => {
                if (!entry || typeof entry !== 'object' || typeof (entry as { src?: unknown }).src !== 'string')
                    return []
                try {
                    const url = new URL((entry as { src: string }).src, resource.url)
                    return url.protocol === 'https:' && (!url.port || url.port === '443') ? [url] : []
                } catch {
                    return []
                }
            })
            .slice(0, 8)
    } catch {
        return []
    }
}

async function firstIcon(request: IconRequest, urls: URL[]) {
    const resources = await Promise.all(urls.map((url) => fetchResource(request, url, maxIconBytes)))
    for (const resource of resources) {
        const icon = iconData(resource)
        if (icon) return icon
    }
    return null
}

async function fetchIcon(host: string, useDoh: boolean): Promise<string | null> {
    const request = createIconRequest(useDoh)
    const origin = new URL(`https://${host}/`)
    const preferredPath = siteIconPaths.get(host)
    if (preferredPath) {
        const preferred = iconData(await fetchResource(request, new URL(preferredPath, origin), maxIconBytes))
        if (preferred) return preferred
    }
    const primary = iconData(await fetchResource(request, new URL('/favicon.ico', origin), maxIconBytes))
    if (primary) return primary

    const page = await fetchResource(request, new URL(sitePages.get(host) ?? '/', origin), maxPageBytes)
    if (page?.contentType.toLowerCase().includes('text/html')) {
        const html = page.bytes.toString('utf8')
        const base = pageBaseUrl(html, page.url)
        const declared = await firstIcon(request, declaredIcons(html, base))
        if (declared) return declared
        const manifestUrl = declaredManifest(html, base)
        if (manifestUrl) {
            const manifest = await fetchResource(request, manifestUrl, maxPageBytes)
            const manifestIcon = await firstIcon(request, manifestIcons(manifest))
            if (manifestIcon) return manifestIcon
        }
    }
    const knownPaths = [
        '/favicon.png',
        '/favicon-32x32.png',
        '/favicon-16x16.png',
        '/favicon-96x96.png',
        '/apple-touch-icon.png',
        '/apple-touch-icon-precomposed.png',
        '/android-chrome-192x192.png',
        '/favicon.svg',
    ].map((path) => new URL(path, origin))
    const siteIcon = await firstIcon(request, knownPaths)
    if (siteIcon) return siteIcon

    return firstIcon(request, [
        new URL(`https://icons.duckduckgo.com/ip3/${encodeURIComponent(host)}.ico`),
        new URL(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`),
    ])
}

export function createSiteIconLookup(useDoh: boolean) {
    const cache = new Map<string, { icon: string | null; expires: number }>()
    const pending = new Map<string, Promise<string | null>>()
    return async function siteIcon(hostname: string) {
        const host = hostname.toLowerCase()
        if (!iconHostname(host)) return null
        const cached = cache.get(host)
        if (cached && cached.expires > Date.now()) return cached.icon
        const inFlight = pending.get(host)
        if (inFlight) return inFlight
        if (pending.size >= 16) return null
        const fetch = fetchIcon(host, useDoh)
            .catch(() => null)
            .then((icon) => {
                if (cache.size >= 256) cache.delete(cache.keys().next().value!)
                cache.set(host, { icon, expires: Date.now() + (icon ? 24 * 60 : 5) * 60_000 })
                pending.delete(host)
                return icon
            })
        pending.set(host, fetch)
        return fetch
    }
}
