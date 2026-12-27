import { petWindow } from '../../desktop/pet'
import { isDesktopRuntime } from '../../desktop/runtime'
import { createApp } from 'vue'
import PetBubble from './PetBubble.vue'
import { installPawMenu } from './paw-menu'
import brand from '../brand.svg?raw'
import { PetBehavior } from '../../features/settings/pet-behavior'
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
cat.innerHTML = brand
const pupils = cat.querySelectorAll<SVGGElement>('.pupils')
const motion = matchMedia('(prefers-reduced-motion: reduce)')
let reduced = motion.matches
let behavior = new PetBehavior(performance.now())
let press: { id: number; x: number; y: number; offset: number[] } | undefined
let dragged = false

function look(x: number, y: number) {
    // Normalize both pupils around the centre of the original right-looking artwork.
    const distance = Math.hypot(x, y, 0.38)
    const transform = `translate(${-40 + (34 * x) / distance}px, ${10 + (25 * y) / distance}px)`
    for (const pupil of pupils) pupil.style.transform = transform
}

let timer: number | undefined
let previous: [number, number] | undefined
let sampling = false
let lastPose = ''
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
    let delay = 150
    try {
        const [x, y, idle, dock] = await petWindow.gaze()
        if (!reduced && !document.hidden) {
            const moved = previous?.[0] !== x || previous[1] !== y
            previous = [x, y]
            behavior.update(performance.now(), Math.hypot(x, y), moved, idle, dock)
            render(moved)
            if (moved || behavior.action || ['waking', 'landing'].includes(behavior.mood)) delay = 33
        }
    } catch {
        delay = 1000
    } finally {
        sampling = false
        if (!document.hidden && !reduced) timer = window.setTimeout(sample, delay)
    }
}

render()
if (isDesktopRuntime()) {
    const menu = installPawMenu(cat, () => !press)
    createApp(PetBubble, { cat }).mount('#pet-notice')
    document.addEventListener('visibilitychange', sample)
    motion.addEventListener('change', (event) => {
        reduced = event.matches
        previous = undefined
        behavior = new PetBehavior(performance.now())
        render(true)
        void sample()
    })
    void sample()
    cat.addEventListener('pointerdown', (event) => {
        if (menu.active || event.button !== 0 || !event.isPrimary) return
        behavior.clearStroke()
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
