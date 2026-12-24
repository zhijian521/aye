import type { ThemeId } from './theme-catalog'
import type { Colors } from './theme-colors'

// Local vector artwork, drawn from the same palette as the controls.
// Key motifs by stable ID so reordering the library never changes the artwork.
const motifs: Partial<Record<ThemeId, string>> = {
    seal: 'temple',
    porcelain: 'temple',
    vermilion: 'temple',
    mist: 'beacon',
    dusk: 'beacon',
    atlas: 'sea',
    apricot: 'sea',
    nacre: 'sea',
    bamboo: 'bamboo',
    aurora: 'aurora',
    letterpress: 'city',
    cobalt: 'city',
    sodium: 'city',
    oat: 'dune',
    cocoa: 'dune',
    dunhuang: 'dune',
    mint: 'forest',
    malachite: 'forest',
    lime: 'forest',
    carbon: 'snow',
    frost: 'snow',
    kintsugi: 'snow',
}

export function landscape(id: ThemeId, dark: boolean, colors: Colors, home = false) {
    let seed = [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 2147483647, 7)
    const random = (n: number) => Math.floor(((seed = (seed * 16807) % 2147483647) / 2147483647) * n)
    const { canvas, rail, key, ink, overlay, accent } = colors
    const kind = motifs[id] ?? 'peaks'
    const sea = kind === 'sea' || kind === 'beacon'
    const x = home ? 398 : random(2) ? 334 + random(54) : 92 + random(64)
    const nodes: string[] = []
    function path(d: string, fill: string, opacity = 1) {
        nodes.push(`<path d="${d}" fill="${fill}" opacity="${opacity}"/>`)
    }
    nodes.push(`<rect width="480" height="200" fill="${canvas}"/>`)
    path('M0 0H480V200H0Z', dark ? rail : overlay, 0.24)
    if (dark) {
        for (let i = 0; i < 54; i++) nodes.push(`<circle cx="${random(480)}" cy="${random(96)}" r=".8" fill="${ink}"/>`)
    }
    if (kind === 'aurora') {
        for (let i = 0; i < 12; i++)
            path(`M0 ${3 * i} Q110 118 230 ${4 * i} T480 16 v8 Q313 0 230 ${4 * i + 12} T0 ${i * 3}`, accent, 0.09)
    }
    nodes.push(`<circle cx="${x}" cy="48" r="${home ? 21 : 29}" fill="${key}"/>`)
    if (dark && !sea) nodes.push(`<circle cx="${x - 9}" cy="41" r="${home ? 19 : 26}" fill="${canvas}"/>`)
    for (let i = 0; i < 5; i++)
        path(`M${random(480) - 60} ${24 + random(45)}l55 -2 11 -1 64 3Z`, overlay, dark ? 0.3 : 0.85)
    for (let i = 0; i < 3; i++)
        path(`M${(x > 200 ? 115 : 314) + i * 18} ${30 + random(20)}q6 -1 8 2q2 -6 9 -5q-6 1 -8 8Z`, ink, 0.54)
    for (let layer = 0; layer < 5; layer++) {
        const base = (sea ? 72 : 70) + layer * (sea ? 13 : 23)
        const phase = random(40)
        const smooth = kind === 'dune'
        const altitude = Array.from({ length: 161 }, (_, i) => {
            const hills = Math.sin(i / 16 + phase) * 14 + Math.cos(i / 6.5 + phase) * 6
            const dip = home ? 36 - (49 * Math.abs(i - 80)) / 80 : 0
            return Math.round(base + hills + dip + (smooth ? 0 : random(9) + Math.sin(i * 0.4) * 4))
        })
        const color = layer === 4 ? rail : layer < 2 ? accent : kind === 'dune' ? key : rail
        let ridge = 'M' + altitude.map((y, i) => `${i * 3} ${y}`).join('L') + 'V220H0Z'
        if (kind === 'city' && layer > 0) {
            for (let i = 0; i < 160; i += 8) {
                const high = altitude[i] - random(62)
                ridge += `M${i * 3} ${high}h${10 + random(14)}v90H${i * 3}Z`
            }
        }
        if (kind === 'temple' && layer === 3) {
            const px = home ? 52 : x > 200 ? 63 : 390
            const y = home ? 55 : altitude[Math.floor(px / 3)] - 46
            ridge += `M${px - 5} ${y}h10v72h-10Z`
            for (let i = 0; i < 4; i++) {
                const w = 10 + i * 3
                ridge += `M${px - w} ${y + i * 10}q${w} 4 ${w} -7q2 10 ${w} 7l-4 5h-${w * 2 - 8}Z`
            }
        }
        if (['forest', 'snow', 'temple'].includes(kind) && layer > 2) {
            for (let i = 0; i < 160; i += 2) {
                if (kind === 'temple' && i > 12 && i < 139) continue
                const h = 6 + random(layer * 8)
                ridge += `M${i * 3} ${altitude[i] - h}l5 ${h + 6}h-10Z`
            }
        }
        path(ridge, color, [0.17, 0.26, 0.39, 0.57, 0.94][layer])
        if (kind === 'snow' && layer === 1) {
            const edge = altitude.map((y, i) => `${i * 3} ${y}`)
            path(
                'M' +
                    edge.join('L') +
                    'L' +
                    altitude
                        .map((y, i) => `${i * 3} ${y + random(14)}`)
                        .reverse()
                        .join('L') +
                    'Z',
                overlay,
                0.8,
            )
        }
    }
    if (sea) {
        path('M0 123H480V200H0Z', canvas)
        path('M0 123H480V200H0Z', rail, 0.3)
        for (let i = 0; i < 70; i++) path(`M${random(480)} ${123 + random(78)}h${random(63)}v1h-63Z`, overlay, 0.55)
        path(
            kind === 'beacon'
                ? 'M310 126l45 -15 6 -43h8l6 37 110 -25v48Z M356 68l9 -9 9 9Z'
                : 'M132 152h42l-7 6h-27Z M152 148V90l-19 58Z M156 148v-43l15 43Z',
            rail,
        )
    }
    if (kind === 'bamboo') {
        for (let i = 0; i < 4; i++) {
            const left = i * 37
            path(`M${left} 200l53 -200h6l-53 200Z`, rail, 0.72)
            for (let j = 0; j < 6; j++) {
                const y = random(140)
                path(`M${left + 54 - Math.round(y / 4)} ${y}q-24 5 -35 24q30 -12 35 -24q24 4 30 21Z`, rail, 0.7)
            }
        }
    }
    if (home) {
        nodes.push(
            `<defs><linearGradient id="fade" x2="0" y2="1"><stop offset=".45" stop-color="${canvas}" stop-opacity="0"/><stop offset="1" stop-color="${canvas}"/></linearGradient></defs><rect width="480" height="200" fill="url(#fade)"/>`,
        )
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="200" viewBox="0 0 480 200" preserveAspectRatio="none">${nodes.join('')}</svg>`
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}
