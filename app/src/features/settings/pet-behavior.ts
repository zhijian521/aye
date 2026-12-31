type Mood = 'awake' | 'sleeping' | 'waking' | 'happy' | 'carried' | 'landing'
type IdleAction = 'ear-left' | 'ear-right' | 'look-left' | 'look-right'
type Side = -1 | 0 | 1

function channel(name: string) {
    try {
        return new BroadcastChannel(name)
    } catch {
        return undefined
    }
}

export type PetReaction = 'wave' | 'heart' | 'smile'
export const petReactionChannel = () => channel('aye.pet.reactions')
// Only allowlisted key identifiers leave the Aye window. Never send editor contents.
export const petKeyChannel = () => channel('aye.pet.keycap')

// The same allowlist controls what leaves the main window and what the pet displays.
const symbols = new Map(
    Object.entries({
        Escape: 'Esc',
        PrintScreen: 'PrtSc',
        ScrollLock: 'ScrLk',
        Pause: 'Pause',
        Backquote: '`',
        Minus: '−',
        Equal: '=',
        Backspace: '⌫',
        Insert: 'Ins',
        Home: 'Home',
        PageUp: 'PgUp',
        Tab: 'Tab',
        BracketLeft: '[',
        BracketRight: ']',
        Backslash: '\\',
        Delete: 'Del',
        End: 'End',
        PageDown: 'PgDn',
        CapsLock: 'Caps',
        Semicolon: ';',
        Quote: "'",
        Enter: '↵',
        Shift: 'Shift',
        ShiftLeft: 'L⇧',
        ShiftRight: 'R⇧',
        Comma: ',',
        Period: '.',
        Slash: '/',
        ControlLeft: 'LCtrl',
        ControlRight: 'RCtrl',
        MetaLeft: 'LWin',
        MetaRight: 'RWin',
        Alt: 'Alt',
        AltLeft: 'LAlt',
        AltRight: 'RAlt',
        ContextMenu: 'Menu',
        Space: 'Space',
        ArrowUp: '↑',
        ArrowDown: '↓',
        ArrowLeft: '←',
        ArrowRight: '→',
    }),
)

export function petKeyName(code: string) {
    if (/^Key[A-Z]$/.test(code)) return code.slice(3)
    if (/^Digit[0-9]$/.test(code)) return code.slice(5)
    if (/^F(?:[1-9]|1[0-2])$/.test(code)) return code
    return symbols.get(code)
}

const punctuation = new Map([['-', 'Minus']])
for (const [code, name] of symbols) {
    if (name.length === 1 && name.charCodeAt(0) < 128) punctuation.set(name, code)
}

// Some Windows input sources provide a virtual key but no scan code in WebView2.
function petKeyCode(event: KeyboardEvent) {
    if (event.code && !['Unidentified', 'Alt', 'Shift'].includes(event.code)) return event.code
    if (event.location === KeyboardEvent.DOM_KEY_LOCATION_NUMPAD) return
    const key = event.key === 'AltGraph' ? 'Alt' : event.key
    if (key === 'Alt' || key === 'Shift' || event.code === 'Alt' || event.code === 'Shift') {
        const modifier = key === 'Shift' || event.code === 'Shift' ? 'Shift' : 'Alt'
        const left = modifier === 'Shift' ? 160 : 164
        if (event.location === KeyboardEvent.DOM_KEY_LOCATION_LEFT || event.keyCode === left) return modifier + 'Left'
        if (event.location === KeyboardEvent.DOM_KEY_LOCATION_RIGHT || event.keyCode === left + 1)
            return modifier + 'Right'
        return modifier
    }
    if (key === 'Unidentified' || !key) {
        if (event.keyCode === 20) return 'CapsLock'
        if (event.keyCode >= 112 && event.keyCode <= 123) return 'F' + (event.keyCode - 111)
    }
    if (/^[a-z]$/i.test(event.key)) return 'Key' + event.key.toUpperCase()
    if (/^[0-9]$/.test(event.key)) return 'Digit' + event.key
    if (event.key === ' ') return 'Space'
    if (event.key.length === 1) return punctuation.get(event.key)
    if (/^(Shift|Control|Meta)$/.test(event.key)) {
        if (event.location === KeyboardEvent.DOM_KEY_LOCATION_LEFT) return event.key + 'Left'
        if (event.location === KeyboardEvent.DOM_KEY_LOCATION_RIGHT) return event.key + 'Right'
        return
    }
    return event.key
}

function canShowKey(event: Event) {
    const target = event.composedPath()[0]
    if (!(target instanceof HTMLElement)) return false
    if (
        target.closest(
            'input:not([type="search"], [type="checkbox"], [type="radio"]), select, [autocomplete="one-time-code"]',
        )
    )
        return false
    if (target.closest('[data-pet-keys]')) return true
    return (
        !target.isContentEditable &&
        !target.closest('textarea, [contenteditable], dialog, [role="dialog"], [role="textbox"], [role="combobox"]')
    )
}

export function linkPetKeys() {
    const channel = petKeyChannel()
    if (!channel) return
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    let pendingRelease: EventTarget | null = null
    function press(event: KeyboardEvent) {
        if (!event.isTrusted || event.repeat) return
        if (event.type === 'keyup' && pendingRelease !== event.target) return
        pendingRelease = null
        if (reduced.matches || !canShowKey(event)) return
        const code = petKeyCode(event)
        if (code && petKeyName(code)) channel?.postMessage(code)
        // An IME can emit both a Process down and a Process up before the actual keyup.
        else if (event.key === 'Process' || event.keyCode === 229) {
            pendingRelease = event.target
        }
    }
    function focus(event: FocusEvent) {
        pendingRelease = null
        if (!canShowKey(event)) channel?.postMessage(null)
    }
    function leave() {
        pendingRelease = null
        channel?.postMessage(null)
    }
    window.addEventListener('blur', leave)
    window.addEventListener('keydown', press, true)
    window.addEventListener('keyup', press, true)
    window.addEventListener('focusin', focus, true)
    return () => {
        window.removeEventListener('blur', leave)
        window.removeEventListener('keydown', press, true)
        window.removeEventListener('keyup', press, true)
        window.removeEventListener('focusin', focus, true)
        leave()
        channel.close()
    }
}

// Deadlines share the gaze sampler's clock. No idle callbacks survive a drag or a nap.
export class PetBehavior {
    mood: Mood = 'awake'
    action?: IdleAction
    near = false
    tucked: Side = 0
    private until = 0
    private lastMotion: number
    private nextEar = 0
    private nextLook = 0
    private retreatAt = 0
    private stroke?: { start: number; turn: number; time: number }

    constructor(now: number) {
        this.lastMotion = now
        this.schedule(now)
    }

    private schedule(now: number) {
        this.nextEar = now + 7000 + Math.random() * 11000
        this.nextLook = now + 11000 + Math.random() * 12000
    }

    private setMood(mood: Mood, now: number, duration = 0) {
        this.mood = mood
        this.until = now + duration
        this.action = undefined
        this.stroke = undefined
        this.schedule(now)
    }

    carry(now: number) {
        this.tucked = 0
        this.setMood('carried', now)
    }

    release(now: number) {
        this.retreatAt = now + 900
        this.setMood('landing', now, 420)
    }

    // Require a sweep and a reversal across the forehead with no mouse button held.
    strokeHead(x: number, y: number, now: number) {
        if (this.mood !== 'awake' || x < 0.14 || x > 0.86 || y < 0.1 || y > 0.42) {
            this.stroke = undefined
            return
        }
        if (!this.stroke || now - this.stroke.time > 950) {
            this.stroke = { start: x, turn: x, time: now }
            return
        }
        const { start, turn } = this.stroke
        const direction = Math.sign(turn - start)
        if (Math.abs(turn - start) >= 0.19 && (turn - x) * direction >= 0.16) {
            this.setMood('happy', now, 1350)
        } else if (Math.abs(x - start) > Math.abs(turn - start) || (x - start) * direction < 0) {
            this.stroke.turn = x
        }
    }

    clearStroke() {
        this.stroke = undefined
    }

    wakeForKey(now: number) {
        if (this.mood === 'sleeping' || this.mood === 'waking') this.setMood('awake', now)
    }

    update(now: number, distance: number, moved: boolean, idle: boolean, side: Side) {
        this.near = distance < (this.near ? 1.35 : 1.1)
        if (moved) this.lastMotion = now
        if (this.mood === 'carried') return
        if (this.near) this.retreatAt = now + 700
        this.tucked = now >= this.retreatAt ? side : 0

        if (idle) {
            if (this.mood !== 'sleeping') this.setMood('sleeping', now)
            return
        }
        if (this.mood === 'sleeping') this.setMood('waking', now, 650)
        if (this.mood !== 'awake') {
            if (now < this.until) return
            this.setMood('awake', now)
        }
        if (now >= this.until || (moved && this.action?.startsWith('look'))) this.action = undefined
        if (this.action) return
        if (!this.near && now >= this.nextLook && now - this.lastMotion >= 3500) {
            this.action = Math.random() < 0.5 ? 'look-left' : 'look-right'
            this.until = now + 950
            this.nextLook = now + 16000 + Math.random() * 14000
        } else if (now >= this.nextEar) {
            this.action = Math.random() < 0.5 ? 'ear-left' : 'ear-right'
            this.until = now + 520
            this.nextEar = now + 9000 + Math.random() * 15000
        }
    }
}
