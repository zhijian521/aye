type Mood = 'awake' | 'sleeping' | 'waking' | 'happy' | 'carried' | 'landing'
type IdleAction = 'ear-left' | 'ear-right' | 'look-left' | 'look-right'
type Side = -1 | 0 | 1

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
