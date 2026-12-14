<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, useTemplateRef, watch } from 'vue'

const props = defineProps<{ enabled: boolean; variant: 'navigation' | 'compact' | 'detail' }>()

const panel = useTemplateRef<HTMLElement>('panel')
const scroller = useTemplateRef<HTMLElement>('scroller')
const open = ref(false)
const id = useId()
const viewportInset = 8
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
  const bottom = document.documentElement.clientHeight - viewportInset
  const compact = props.variant === 'compact'
  const gap = compact ? 5 : 8
  const left = compact ? anchor.right - offsetWidth
    : anchor.right + gap + offsetWidth <= right ? anchor.right + gap : anchor.left - gap - offsetWidth
  const above = anchor.top - gap - offsetHeight
  const below = anchor.bottom + gap
  const top = props.variant === 'detail' ? anchor.top + (anchor.height - offsetHeight) / 2
    : compact ? (below + offsetHeight > bottom && above >= viewportInset ? above : below) : anchor.top
  popup.style.left = `${Math.max(viewportInset, Math.min(left, right - offsetWidth))}px`
  popup.style.top = `${Math.max(viewportInset, Math.min(top, bottom - offsetHeight))}px`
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
  if (!props.enabled || !anchor.isConnected || anchor.disabled || !popup?.showPopover) return
  trigger = anchor
  clearEnterTimer()
  clearLeaveTimer()
  if (!open.value) {
    popup.showPopover()
    // 详情仅在展开后渲染，等插槽挂载后再按实际高度定位。
    if (props.variant === 'detail') void nextTick(position)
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
  closeAndFocus()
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

function previewOnFocus(event: FocusEvent) {
  if (event.currentTarget instanceof HTMLButtonElement && event.currentTarget.matches(':focus-visible')) show(event.currentTarget)
}

const triggerAttrs = computed(() => !props.enabled ? {} : props.variant === 'detail' ? {
  'aria-describedby': open.value ? id : undefined,
  onPointerenter: pointerEnter,
  onPointerleave: scheduleClose,
  onFocus: previewOnFocus,
  onBlur: close,
  onClick: close,
  onKeydown: (event: KeyboardEvent) => { if (event.key === 'Escape') escape(event) },
} : {
  'aria-expanded': open.value,
  'aria-controls': id,
  'aria-keyshortcuts': 'ArrowRight ArrowDown',
  onPointerenter: pointerEnter,
  onPointerleave: scheduleClose,
  onFocusout: focusOut,
  onKeydown: triggerKeydown,
})

function closeAndFocus() {
  close()
  trigger?.focus({ preventScroll: true })
}

watch(() => props.enabled, (enabled) => { if (!enabled) close() })
onBeforeUnmount(close)
</script>

<template>
  <slot :trigger-attrs="triggerAttrs" :close="close" :open-menu="openMenu" />
  <div v-if="enabled" :id="id" ref="panel" popover="auto" class="hover-flyout"
    :role="variant === 'detail' ? 'tooltip' : undefined"
    :class="variant === 'navigation' ? 'rail-flyout' : variant + '-flyout'"
    @beforetoggle="beforeToggle" @pointerenter="clearLeaveTimer" @pointerleave="scheduleClose" @focusout="focusOut" @keydown.esc="escape">
    <slot v-if="$slots.heading" name="heading" />
    <div ref="scroller" class="hover-flyout-scroll" :class="{ 'rail-flyout-scroll': variant === 'navigation' }">
      <slot v-if="variant !== 'detail' || open" name="content" :close="close" :close-and-focus="closeAndFocus" />
    </div>
  </div>
</template>

<style scoped>
.hover-flyout {
  --flyout-duration: var(--zj-motion-fast, 140ms);
  --zj-muted: var(--zj-heading-muted, #494949);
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
  background: var(--zj-select-menu, #b7b9b8);
  color: var(--zj-ink, #101011);
  box-shadow: inset 0 1px #ffffff4d, 0 3px 7px #1d24202b, 0 10px 24px #1d242035;
  opacity: 0;
  transform: var(--flyout-offset, translateX(-4px));
  pointer-events: none;
  transition:
    opacity var(--flyout-duration) var(--zj-motion-ease, ease-out),
    transform var(--flyout-duration) var(--zj-motion-ease, ease-out),
    display var(--flyout-duration) allow-discrete,
    overlay var(--flyout-duration) allow-discrete;
}
.hover-flyout:popover-open {
  --flyout-duration: var(--zj-motion-enter, 180ms);
  display: grid;
  opacity: 1;
  transform: none;
  pointer-events: auto;
}
@starting-style {
  .hover-flyout:popover-open {
    opacity: 0;
    transform: var(--flyout-offset, translateX(-4px));
  }
}
@media (prefers-reduced-motion: reduce) {
  .hover-flyout { transition: none; }
}
.detail-flyout {
  grid-template-rows: minmax(0, 1fr);
  inline-size: min(19rem, calc(100vw - 16px));
  max-block-size: min(30rem, calc(100dvh - 16px));
  padding: 14px;
  border-color: var(--zj-border);
  border-radius: var(--zj-radius);
  box-shadow: var(--zj-popup-shadow);
}
.compact-flyout {
  --flyout-offset: translateY(-3px);
  grid-template-rows: minmax(0, 1fr);
  inline-size: max-content;
  min-inline-size: min(7rem, calc(100vw - 16px));
  max-inline-size: min(12rem, calc(100vw - 16px));
  padding: 3px;
  border: 1px solid var(--zj-border, #24262522);
  border-radius: 9px;
  box-shadow: var(--zj-popup-shadow, inset 0 1px #ffffff40, 0 4px 12px #20252140);
}
.hover-flyout-scroll {
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: none;
}
.rail-flyout-scroll { padding: 4px; }
</style>
