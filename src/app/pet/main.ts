import { petWindow } from '../../desktop/pet'
import { isDesktopRuntime } from '../../desktop/runtime'
import brand from '../brand.svg?raw'
import { PetBehavior } from '../../features/settings/pet-behavior'
import { readPetDrop } from '../../features/settings/pet-drop'
import './pet.css'

// This entry only loads our bundled logo and the pet bridge, never the workbench.
const cat = document.querySelector('button')!
cat.innerHTML = brand
const pupils = cat.querySelectorAll<SVGGElement>('.pupils')
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
let behavior = new PetBehavior(performance.now())
let press: { id: number; x: number; y: number; offset: number[] } | undefined
let dragged = false

function look(x: number, y: number) {
  // Normalize both pupils around the centre of the original right-looking artwork.
  const distance = Math.hypot(x, y, 0.38)
  const transform = `translate(${-40 + 34 * x / distance}px, ${10 + 25 * y / distance}px)`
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
  if (action === 'look-left' || action === 'look-right') look(action === 'look-left' ? -1 : 1, -.18)
  else if (mood === 'carried' || mood === 'sleeping') look(0, 0)
  else look(...(previous ?? [0, 0]))
}

async function sample() {
  window.clearTimeout(timer)
  if (sampling || document.hidden || reduced.matches) return
  sampling = true
  let delay = 150
  try {
    const [x, y, idle, dock] = await petWindow.gaze()
    if (!reduced.matches && !document.hidden) {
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
    if (!document.hidden && !reduced.matches) timer = window.setTimeout(sample, delay)
  }
}

render()
if (isDesktopRuntime()) {
  document.addEventListener('visibilitychange', sample)
  reduced.addEventListener('change', () => {
    previous = undefined
    behavior = new PetBehavior(performance.now())
    render(true)
    void sample()
  })
  void sample()
  cat.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary) return
    behavior.clearStroke()
    dragged = false
    press = {
      id: event.pointerId, x: event.screenX, y: event.screenY,
      offset: [event.clientX / innerWidth, event.clientY / innerHeight],
    }
    cat.setPointerCapture(event.pointerId)
  })
  cat.addEventListener('lostpointercapture', event => {
    if (press?.id !== event.pointerId) return
    if (dragged) {
      void petWindow.drag(press.offset, true).catch(console.error)
      if (!reduced.matches) {
        behavior.release(performance.now())
        render()
      }
    }
    press = undefined
  })
  cat.addEventListener('pointerleave', () => behavior.clearStroke())
  cat.addEventListener('pointermove', event => {
    if (!press && !event.buttons && event.isPrimary && !reduced.matches) {
      behavior.strokeHead(event.clientX / innerWidth, event.clientY / innerHeight, performance.now())
      render()
      return
    }
    if (press?.id !== event.pointerId || event.buttons !== 1) return
    if (!dragged && Math.hypot(event.screenX - press.x, event.screenY - press.y) < 5) return
    if (!dragged && !reduced.matches) {
      behavior.carry(performance.now())
      render()
    }
    dragged = true
    void petWindow.drag(press.offset, false).catch(console.error)
  })
  cat.addEventListener('click', event => {
    if (!dragged || event.detail === 0) void petWindow.open().catch(console.error)
  })
  function menu(keyboard: boolean) {
    cat.focus({ preventScroll: true })
    void petWindow.menu(keyboard).catch(console.error)
  }
  document.addEventListener('contextmenu', event => {
    event.preventDefault()
    menu(event.button !== 2)
  })
  document.addEventListener('keydown', event => {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
    event.preventDefault()
    if (!event.repeat) menu(true)
  })
  document.addEventListener('dragover', event => {
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    cat.toggleAttribute('data-drop', true)
  })
  document.addEventListener('dragleave', () => cat.removeAttribute('data-drop'))
  document.addEventListener('drop', event => {
    event.preventDefault()
    cat.removeAttribute('data-drop')
    if (event.dataTransfer) void readPetDrop(event.dataTransfer).then(petWindow.preview).catch(console.error)
  })
}
