<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, useTemplateRef, watch } from 'vue'
import SidebarNav from './SidebarNav.vue'
import type { RailFlyoutMenu } from './types'

const props = defineProps<{ menu?: RailFlyoutMenu }>()
const emit = defineEmits<{ select: [id: string] }>()

const panel = useTemplateRef<HTMLElement>('panel')
const scroller = useTemplateRef<HTMLElement>('scroller')
const open = ref(false)
const id = useId()
const viewportInset = 8
const triggerGap = 8
const openDelay = 100
const closeDelay = 180
let trigger: HTMLButtonElement | undefined
let enterTimer: ReturnType<typeof setTimeout> | undefined
let leaveTimer: ReturnType<typeof setTimeout> | undefined

function clearEnterTimer() {
  clearTimeout(enterTimer)
  enterTimer = undefined
}

function clearLeaveTimer() {
  clearTimeout(leaveTimer)
  leaveTimer = undefined
}

function position() {
  const popup = panel.value
  if (!popup || !trigger || !open.value) return
  const anchor = trigger.getBoundingClientRect()
  const { offsetWidth, offsetHeight } = popup
  const right = document.documentElement.clientWidth - viewportInset
  const next = anchor.right + triggerGap
  const previous = anchor.left - triggerGap - offsetWidth
  const left = next + offsetWidth <= right ? next : Math.max(viewportInset, previous)
  const top = Math.max(viewportInset, Math.min(anchor.top, window.innerHeight - offsetHeight - viewportInset))
  popup.style.left = `${left}px`
  popup.style.top = `${top}px`
}

function close() {
  clearEnterTimer()
  clearLeaveTimer()
  if (open.value) panel.value?.hidePopover()
}

function beforeToggle(event: ToggleEvent) {
  open.value = event.newState === 'open'
  // 退场时保留绘制，不保留面板内的交互和焦点。
  if (panel.value) panel.value.inert = !open.value
  if (open.value) {
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
  } else {
    clearLeaveTimer()
    window.removeEventListener('resize', position)
    window.removeEventListener('scroll', position, true)
  }
}

function show(anchor: HTMLButtonElement) {
  const popup = panel.value
  if (!popup?.showPopover) return
  trigger = anchor
  clearEnterTimer()
  clearLeaveTimer()
  if (!open.value) {
    popup.showPopover()
    if (scroller.value) scroller.value.scrollTop = 0
  }
  position()
}

function pointerEnter(event: PointerEvent) {
  if (event.pointerType !== 'mouse') return
  clearLeaveTimer()
  if (open.value) return
  clearEnterTimer()
  const anchor = event.currentTarget as HTMLButtonElement
  enterTimer = setTimeout(() => show(anchor), openDelay)
}

function scheduleClose(event: PointerEvent) {
  if (event.pointerType !== 'mouse') return
  clearEnterTimer()
  if (!open.value) return
  clearLeaveTimer()
  // 允许指针穿过按钮与面板之间的间距，不闪退。
  leaveTimer = setTimeout(() => {
    if (!panel.value?.contains(document.activeElement)) close()
  }, closeDelay)
}

function focusOut(event: FocusEvent) {
  if (!open.value || event.relatedTarget === trigger || panel.value?.contains(event.relatedTarget as Node | null)) return
  if (!trigger?.matches(':hover') && !panel.value?.matches(':hover')) close()
}

function escape(event: KeyboardEvent) {
  clearEnterTimer()
  if (!open.value) return
  event.preventDefault()
  event.stopPropagation()
  close()
  trigger?.focus({ preventScroll: true })
}

function triggerKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    escape(event)
  } else if (panel.value?.showPopover && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
      (event.key === 'ArrowRight' || event.key === 'ArrowDown')) {
    event.preventDefault()
    openMenu(event)
  }
}

function openMenu(event: MouseEvent | KeyboardEvent) {
  if (!(event.currentTarget instanceof HTMLButtonElement)) return
  show(event.currentTarget)
  if (open.value) panel.value?.querySelector('button')?.focus()
}

const triggerAttrs = computed(() => props.menu ? {
  'aria-expanded': open.value,
  'aria-controls': id,
  'aria-keyshortcuts': 'ArrowRight ArrowDown',
  onPointerenter: pointerEnter,
  onPointerleave: scheduleClose,
  onFocusout: focusOut,
  onKeydown: triggerKeydown,
} : {})

function select(id: string) {
  close()
  emit('select', id)
}

watch(() => props.menu, (menu) => { if (!menu) close(); else position() })
onBeforeUnmount(close)
</script>

<template>
  <slot :trigger-attrs="triggerAttrs" :close="close" :open-menu="openMenu" />
  <div v-if="menu" :id="id" ref="panel" popover="auto" class="rail-flyout"
    @beforetoggle="beforeToggle" @pointerenter="clearLeaveTimer" @pointerleave="scheduleClose" @focusout="focusOut" @keydown.esc="escape">
    <h2 class="rail-flyout-title">{{ menu.title }}</h2>
    <div ref="scroller" class="rail-flyout-scroll">
      <SidebarNav :groups="menu.groups" :label="menu.title" :model-value="menu.selected ?? ''" @select="select" />
    </div>
  </div>
</template>

<style scoped>
.rail-flyout {
  --flyout-duration: var(--zj-motion-fast, 140ms);
  --zj-muted: #494949;
  display: none;
  grid-template-rows: auto minmax(0, 1fr);
  position: fixed;
  inset: auto;
  margin: 0;
  inline-size: min(15rem, calc(100vw - 16px));
  max-block-size: min(25rem, 50dvh);
  box-sizing: border-box;
  padding: 13px 8px 9px;
  overflow: clip;
  border: 1px solid #eef7f078;
  border-radius: 13px;
  background-color: var(--zj-rail-flyout-surface, #c5c9c7);
  background-image: linear-gradient(160deg, #f6fcf83b, transparent 58%);
  color: var(--zj-ink, #101011);
  box-shadow: inset 0 1px #ffffff4d, 0 3px 7px #1d24202b, 0 10px 24px #1d242035;
  opacity: 0;
  transform: translateX(-4px);
  pointer-events: none;
  transition:
    opacity var(--flyout-duration) var(--zj-motion-ease, ease-out),
    transform var(--flyout-duration) var(--zj-motion-ease, ease-out),
    display var(--flyout-duration) allow-discrete,
    overlay var(--flyout-duration) allow-discrete;
}
.rail-flyout:popover-open {
  --flyout-duration: var(--zj-motion-enter, 180ms);
  display: grid;
  opacity: 1;
  transform: none;
  pointer-events: auto;
}
@starting-style {
  .rail-flyout:popover-open {
    opacity: 0;
    transform: translateX(-4px);
  }
}
@media (prefers-reduced-motion: reduce) {
  .rail-flyout { transition: none; }
}
.rail-flyout-title {
  margin: 0 4px 5px;
  padding: 0 4px 8px;
  border-block-end: 1px solid #263d3424;
  font-size: 16px;
  font-weight: 400;
  overflow-wrap: anywhere;
}
.rail-flyout-scroll {
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: none;
  padding: 4px;
}
</style>
