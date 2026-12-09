import { Resolver } from 'node:dns/promises'
import { get } from 'node:https'

const maxIconBytes = 64 * 1024
const maxPageBytes = 256 * 1024
const resolver = new Resolver({ timeout: 1500, tries: 1 })
const cache = new Map<string, { icon: string | null; expires: number }>()
const pending = new Map<string, Promise<string | null>>()

interface FetchedResource {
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

async function publicAddresses(host: string) {
  if (!iconHostname(host)) return []
  try {
    const addresses = await resolver.resolve4(host)
    return addresses.length && addresses.every(publicAddress) ? addresses : []
  } catch {
    return []
  }
}

async function fetchResource(url: URL, maxBytes: number): Promise<FetchedResource | null> {
  if (url.protocol !== 'https:' || (url.port && url.port !== '443')) return null
  const addresses = await publicAddresses(url.hostname)
  if (!addresses.length) return null

  return new Promise((resolve) => {
    let settled = false
    const finish = (result: FetchedResource | null) => {
      if (settled) return
      settled = true
      resolve(result)
    }
    const request = get(
      {
        hostname: addresses[0],
        servername: url.hostname,
        headers: { Host: url.hostname, Accept: 'image/*,text/html;q=0.8' },
        path: `${url.pathname}${url.search}`,
        signal: AbortSignal.timeout(2500),
      },
      (response) => {
        if (response.statusCode !== 200 || Number(response.headers['content-length']) > maxBytes) {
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
            contentType: String(response.headers['content-type'] ?? ''),
            bytes: Buffer.concat(chunks),
          }),
        )
      },
    )
    request.on('error', () => finish(null))
  })
}

function imageType(bytes: Buffer) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png'
  if (bytes.subarray(0, 4).equals(Buffer.from([0, 0, 1, 0]))) return 'x-icon'
  if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return 'jpeg'
  if (/^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6))) return 'gif'
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp'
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
  const value = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s/>]+))`, 'i'))
  return (value?.[1] ?? value?.[2] ?? value?.[3])?.replace(/&amp;/gi, '&')
}

function declaredIcons(html: string, host: string) {
  const pageUrl = new URL(`https://${host}/`)
  const baseTag = html.match(/<base\b[^>]*>/i)?.[0]
  const baseHref = baseTag && attribute(baseTag, 'href')
  let baseUrl = pageUrl
  if (baseHref) {
    try {
      baseUrl = new URL(baseHref, pageUrl)
    } catch {
      baseUrl = pageUrl
    }
  }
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

async function firstIcon(urls: URL[]) {
  const resources = await Promise.all(urls.map((url) => fetchResource(url, maxIconBytes)))
  for (const resource of resources) {
    const icon = iconData(resource)
    if (icon) return icon
  }
  return null
}

async function fetchIcon(host: string): Promise<string | null> {
  const primary = iconData(await fetchResource(new URL(`https://${host}/favicon.ico`), maxIconBytes))
  if (primary) return primary

  const homepage = await fetchResource(new URL(`https://${host}/`), maxPageBytes)
  const declared = homepage?.contentType.toLowerCase().includes('text/html')
    ? declaredIcons(homepage.bytes.toString('utf8'), host)
    : []
  const knownPaths = [
    '/favicon.png',
    '/apple-touch-icon.png',
    '/apple-touch-icon-precomposed.png',
    '/favicon.svg',
  ].map((path) => new URL(path, `https://${host}/`))
  const siteIcon = await firstIcon([...declared, ...knownPaths])
  if (siteIcon) return siteIcon

  return firstIcon([
    new URL(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`),
    new URL(`https://icons.duckduckgo.com/ip3/${encodeURIComponent(host)}.ico`),
  ])
}

export async function siteIcon(hostname: string) {
  const host = hostname.toLowerCase()
  if (!iconHostname(host)) return null
  const cached = cache.get(host)
  if (cached && cached.expires > Date.now()) return cached.icon
  const inFlight = pending.get(host)
  if (inFlight) return inFlight
  if (pending.size >= 16) return null
  const fetch = fetchIcon(host)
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
