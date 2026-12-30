import { petKeyName } from '../../features/settings/pet-behavior'

// Five rows, each 15 standard key widths, viewed from the cat's side of the desk.
type KeyUnit = string | [code: string, width: number]
const letters = (row: string) => [...row].map((letter) => 'Key' + letter)
const rows: KeyUnit[][] = [
    ['Escape', ...[...'1234567890'].map((n) => 'Digit' + n), 'Minus', 'Equal', ['Backspace', 2]],
    [['Tab', 1.5], ...letters('QWERTYUIOP'), 'BracketLeft', 'BracketRight', ['Backslash', 1.5]],
    [['CapsLock', 1.75], ...letters('ASDFGHJKL'), 'Semicolon', 'Quote', ['Enter', 2.25]],
    [['ShiftLeft', 2.25], ...letters('ZXCVBNM'), 'Comma', 'Period', 'Slash', ['ShiftRight', 2.75]],
    [
        ['ControlLeft', 1.25],
        ['MetaLeft', 1.25],
        ['AltLeft', 1.25],
        ['Space', 6.25],
        'AltRight',
        'ArrowLeft',
        'ArrowDown',
        'ArrowUp',
        'ArrowRight',
    ],
]

function keyColor(code: string, span: number) {
    if (code === 'Escape') return 'var(--pet-bean)'
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Enter'].includes(code)) return 'var(--pet-eye)'
    if (code !== 'Space' && (span > 1 || code.startsWith('Arrow') || code === 'AltRight')) return 'url(#modifier)'
    return 'url(#porcelain)'
}

export function createKeyboard(cat: HTMLButtonElement) {
    const bed = cat.querySelector<SVGGElement>('.key-bed')!
    const pop = cat.querySelector<SVGGElement>('.key-pop')!
    const label = pop.querySelector('text')!
    const light = cat.querySelector<SVGGElement>('.key-light')!
    const top = light.querySelector('rect')!
    const paw = cat.querySelector<SVGGElement>('.typing-paw')!
    const mitten = paw.querySelector('use')!
    type Position = { x: number; y: number; width: number }
    const positions = new Map<string, Position>()
    let clearTimer: number | undefined
    function reset() {
        clearTimeout(clearTimer)
        cat.removeAttribute('data-tap')
        cat.removeAttribute('data-key')
        cat.removeAttribute('data-highlight')
        label.textContent = ''
    }
    // Both axes face the cat. Spread the front row slightly for perspective.
    rows.forEach((units, row) => {
        const pitch = 43.5 - row * 1.5
        const y = 924 - row * 43
        let right = 379 + 7.5 * pitch
        for (const unit of units) {
            const [code, span] = typeof unit === 'string' ? ([unit, 1] as const) : unit
            const x = right - (span * pitch) / 2
            const width = span * pitch - 7
            right -= span * pitch
            positions.set(code, { x, y, width })
            const key = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
            key.dataset.code = code
            key.setAttribute('x', String(x - width / 2))
            key.setAttribute('y', String(y - 17.5))
            key.setAttribute('width', String(width))
            key.setAttribute('height', '35')
            key.setAttribute('rx', '8')
            key.setAttribute('fill', keyColor(code, span))
            bed.append(key)
        }
    })

    function showKey(code: string, name: string) {
        const key = positions.get(code)
        cat.dataset.key = code
        cat.toggleAttribute('data-highlight', !!key)
        if (key) {
            const { x, y, width } = key
            light.setAttribute('transform', `translate(${x} ${y})`)
            top.setAttribute('width', String(width))
            top.setAttribute('x', String(-width / 2))
            cat.style.setProperty('--paw-x', Math.max(92, Math.min(x, 642)) - mitten.x.baseVal.value + 'px')
            cat.style.setProperty('--paw-y', y - mitten.y.baseVal.value - 112 + 'px')
        }
        const wide = name.length > 1
        label.textContent = name
        label.setAttribute('font-size', String(wide ? Math.min(117, 425 / name.length) : 151))
        pop.querySelector('.key-frame')!.setAttribute('transform', wide ? 'scale(1.6 1)' : 'scale(1)')
        pop.setAttribute('transform', `translate(${key && key.x < 375 ? 547 : 207} 687)`)
    }
    function strike(code?: string) {
        // System activity has no physical key identity. Never guess a key or replace a live one.
        if (code !== undefined) {
            const name = petKeyName(code)
            if (!name) return
            showKey(code, name)
        } else if (cat.hasAttribute('data-tap')) return

        if (cat.hasAttribute('data-tap')) {
            for (const animation of [...paw.getAnimations(), ...top.getAnimations()]) {
                if (animation instanceof CSSAnimation) animation.currentTime = 0
            }
        } else {
            cat.setAttribute('data-tap', '')
        }
        clearTimeout(clearTimer)
        clearTimer = window.setTimeout(reset, code ? 800 : 190)
    }
    return { strike, reset }
}
