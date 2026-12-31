import { petWindow, type PetActivity } from '../../desktop/pet'
import { isDesktopRuntime } from '../../desktop/runtime'
import { createApp } from 'vue'
import PetBubble from './PetBubble.vue'
import { installPawMenu } from './paw-menu'
import artwork from './cat.svg?raw'
import { PetBehavior, petKeyChannel, petKeyName } from '../../features/settings/pet-behavior'
import { createKeyboard } from './keyboard'
import { installReactions } from './reactions'
import { readPetDrop } from '../../features/settings/pet-drop'
import { draftFor } from '../../features/settings/theme-appearance'
import { isThemePreference, readSavedTheme } from '../../features/settings/theme-preferences'
import '../../ui/theme.css'
import '../theme.css'
import { applyAppearance } from '../appearance'
import './pet.css'

function refreshColors() {
    const { id, appearance } = readSavedTheme()
    applyAppearance(id, { ...draftFor(appearance, id), wall: 'native' })
}

refreshColors()
window.addEventListener('storage', (event) => {
    if (isThemePreference(event.key)) refreshColors()
})

// Keep the pet independent of the workbench and its data.
const cat = document.querySelector<HTMLButtonElement>('.pet')!
cat.innerHTML = artwork
const keyboard = createKeyboard(cat)
const pupils = cat.querySelectorAll<SVGGElement>('.pupils')
const torso = cat.querySelector<SVGGElement>('.cat')!
const eyes = cat.querySelector<SVGGElement>('.eyes')!
const motion = matchMedia('(prefers-reduced-motion: reduce)')
let reduced = motion.matches
const desktop = isDesktopRuntime()
const updateRest = desktop ? installReactions(cat, motion) : undefined
let behavior = new PetBehavior(performance.now())
let press: { id: number; x: number; y: number; offset: number[] } | undefined
let dragged = false

function look(x: number, y: number) {
    // Move the face slightly farther than the ears, with the pupils tracking the pointer.
    const distance = Math.hypot(x, y, 0.38)
    const dx = x / distance
    const dy = y / distance
    cat.style.setProperty('--head-x', dx * 8 + 'px')
    cat.style.setProperty('--head-y', dy * 9 + 'px')
    cat.style.setProperty('--tilt', dx * 2 + 'deg')
    cat.style.setProperty('--face-x', dx * 18 + 'px')
    cat.style.setProperty('--face-y', dy * 16 + 'px')
    const transform = `translate(${-40 + 34 * dx}px, ${10 + 25 * dy}px)`
    for (const pupil of pupils) pupil.style.transform = transform
}

let externalKey = false
function releasePaws() {
    externalKey = false
    cat.removeAttribute('data-button')
    keyboard.reset()
    cat.style.removeProperty('--mouse-x')
    cat.style.removeProperty('--mouse-y')
}

function pawsBusy() {
    return behavior.mood !== 'awake' || press || cat.ariaExpanded === 'true' || cat.hasAttribute('data-drop')
}

function playInput(activity: PetActivity, x: number, y: number, moved: boolean) {
    if (externalKey && (activity === 'clear' || activity === 'left' || activity === 'right' || activity === 'both')) {
        keyboard.reset()
        externalKey = false
    }
    const held = cat.hasAttribute('data-button')
    if (activity === 'left' || activity === 'right' || activity === 'both') {
        cat.dataset.button = activity
    } else {
        // A stationary input pulse is a typing hint. Ignore button releases and cursor movement.
        if (typeof activity === 'object') {
            externalKey = true
            keyboard.strike(activity.control)
        } else if (activity === 'input' && !moved && !held) keyboard.strike()
        cat.removeAttribute('data-button')
    }
    if (moved || !cat.style.getPropertyValue('--mouse-x')) {
        cat.style.setProperty('--mouse-x', 34 * Math.tanh(x / 6) + 'px')
        cat.style.setProperty('--mouse-y', 27 * Math.tanh(y / 5) + 'px')
    }
}

let timer: number | undefined
let previous: [number, number] | undefined
let sampling = false
let generation = 0
let lastPose = ''
let awakeSince = performance.now()

// WebView2 即使用 steps() 也会每帧重算无限动画。跟随采样，只写入变化的姿势。
function idlePose(now: number) {
    const { mood } = behavior
    const period = mood === 'sleeping' ? 6000 : 4000
    const step = Math.floor(((now % period) / period) * 32)
    const breath = String(1 - Math.abs(step - 16) / 16)
    if (torso.style.getPropertyValue('--breath') !== breath) torso.style.setProperty('--breath', breath)

    if (mood !== 'awake') awakeSince = now
    // 保留原来每轮 68% 处的一次眨眼，留出足够时间播完 208ms 的短动画。
    const phase = (now - awakeSince) % 5200
    eyes.toggleAttribute('data-blink', phase >= 3536 && phase < 4000)
}

function render(moved = false) {
    const { mood, action, near, tucked } = behavior
    const pose = [mood, action, near, tucked].join('/')
    if (pose === lastPose && !moved) return
    if (pose !== lastPose) {
        cat.dataset.mood = mood
        cat.dataset.action = action ?? ''
        cat.dataset.dock = String(tucked)
        cat.toggleAttribute('data-near', near && mood === 'awake')
        lastPose = pose
    }
    if (action === 'look-left' || action === 'look-right') look(action === 'look-left' ? -1 : 1, -0.18)
    else if (mood === 'carried' || mood === 'sleeping') look(0, 0)
    else look(...(previous ?? [0, 0]))
}

async function sample() {
    window.clearTimeout(timer)
    if (sampling || document.hidden || reduced) return
    sampling = true
    const current = generation
    let delay = 150
    try {
        if (!desktop) {
            idlePose(performance.now())
            delay = 125
            return
        }
        const [x, y, idle, dock, activity] = await petWindow.gaze(!previous)
        if (current === generation && !reduced && !document.hidden) {
            const now = performance.now()
            const moved = previous?.[0] !== x || previous[1] !== y
            previous = [x, y]
            if (!idle && (typeof activity === 'object' || (activity === 'input' && !moved))) {
                behavior.wakeForKey(now)
            }
            behavior.update(now, Math.hypot(x, y), moved, idle && !cat.hasAttribute('data-key'), dock)
            updateRest?.(idle, now)
            idlePose(now)
            render(moved)
            if (pawsBusy()) {
                releasePaws()
            } else {
                playInput(activity, x, y, moved)
            }
            if (
                moved ||
                behavior.action ||
                ['waking', 'landing'].includes(behavior.mood) ||
                activity !== 'rest' ||
                cat.hasAttribute('data-tap')
            )
                delay = 33
            else if (!idle) delay = 65
        }
    } catch {
        if (current !== generation) return
        releasePaws()
        previous = undefined
        delay = 1000
    } finally {
        sampling = false
        if (!document.hidden && !reduced) timer = window.setTimeout(sample, current === generation ? delay : 0)
    }
}

function restart() {
    generation++
    previous = undefined
    awakeSince = performance.now()
    eyes.removeAttribute('data-blink')
    torso.style.removeProperty('--breath')
    releasePaws()
    void sample()
}
document.addEventListener('visibilitychange', restart)
motion.addEventListener('change', (event) => {
    reduced = event.matches
    behavior = new PetBehavior(performance.now())
    restart()
    render(true)
})

render()
if (desktop) {
    const keys = petKeyChannel()
    keys?.addEventListener('message', ({ data }) => {
        if (data === null) {
            if (!externalKey) keyboard.reset()
            return
        }
        if (reduced || document.hidden || typeof data !== 'string' || !petKeyName(data)) return
        behavior.wakeForKey(performance.now())
        render()
        if (!pawsBusy()) {
            externalKey = false
            keyboard.strike(data)
        }
    })
    window.addEventListener('pagehide', () => keys?.close(), { once: true })
    const menu = installPawMenu(cat, () => !press)
    createApp(PetBubble, { cat }).mount('#pet-notice')
    cat.addEventListener('pointerdown', (event) => {
        if (menu.active || event.button !== 0 || !event.isPrimary) return
        behavior.clearStroke()
        releasePaws()
        dragged = false
        press = {
            id: event.pointerId,
            x: event.screenX,
            y: event.screenY,
            offset: [event.offsetX / cat.offsetWidth, event.offsetY / cat.offsetHeight],
        }
        cat.setPointerCapture(event.pointerId)
    })
    cat.addEventListener('lostpointercapture', (event) => {
        if (press?.id !== event.pointerId) return
        if (dragged) {
            void petWindow.drag(press.offset, true).catch(console.error)
            if (!reduced) {
                behavior.release(performance.now())
                render()
            }
        }
        press = undefined
    })
    cat.addEventListener('pointerleave', () => behavior.clearStroke())
    cat.addEventListener('pointermove', (event) => {
        if (menu.active) return
        if (!press && !event.buttons && event.isPrimary && !reduced) {
            behavior.strokeHead(event.offsetX / cat.offsetWidth, event.offsetY / cat.offsetHeight, performance.now())
            render()
            return
        }
        if (press?.id !== event.pointerId || event.buttons !== 1) return
        if (!dragged && Math.hypot(event.screenX - press.x, event.screenY - press.y) < 5) return
        if (!dragged && !reduced) {
            behavior.carry(performance.now())
            render()
        }
        dragged = true
        void petWindow.drag(press.offset, false).catch(console.error)
    })
    cat.addEventListener('click', (event) => {
        if (menu.active) return void menu.close()
        if (!dragged || event.detail === 0) void petWindow.open().catch(console.error)
    })
    document.addEventListener('dragover', (event) => {
        event.preventDefault()
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
        cat.toggleAttribute('data-drop', true)
    })
    document.addEventListener('dragleave', () => cat.removeAttribute('data-drop'))
    document.addEventListener('drop', (event) => {
        event.preventDefault()
        cat.removeAttribute('data-drop')
        if (event.dataTransfer) {
            // Capture the data before the browser invalidates the drag's DataTransfer.
            void Promise.all([readPetDrop(event.dataTransfer), menu.close()])
                .then(([content]) => petWindow.preview(content))
                .catch(console.error)
        }
    })
}
void sample()
