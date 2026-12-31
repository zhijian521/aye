<script setup lang="ts">
import { onMounted, onUnmounted, shallowRef, watch } from 'vue'
import type { PetNoticeResponse, PetNoticeView } from '../../desktop/pet'
import { petWindow } from '../../desktop/pet'
import {
    AgentIcon,
    AlarmClockIcon,
    ArrowUpRightIcon,
    ChecklistIcon,
    CloseIcon,
    EyeIcon,
    TargetIcon,
} from '../../ui/icons'

const { cat } = defineProps<{ cat: HTMLButtonElement }>()
const view = shallowRef<PetNoticeView>()
watch(view, (next) => {
    if (next?.[0].kind) cat.dataset.notice = next[0].kind
    else delete cat.dataset.notice
})
let generation = 0
let sending = false
async function refresh() {
    const request = ++generation
    if (cat.getAttribute('aria-expanded') === 'true') {
        view.value = undefined
        return
    }
    const next = await petWindow.reminder().catch(() => null)
    if (request === generation) view.value = next || undefined
}
async function respond(action: PetNoticeResponse['action']) {
    if (!view.value || sending) return
    const token = view.value[0].token
    sending = true
    const focused = document.activeElement?.closest('#pet-notice')
    try {
        await petWindow.reminder({ token, action })
        if (action === 'open') await petWindow.open()
        if (view.value?.[0].token === token) view.value = undefined
        if (focused && document.hasFocus()) cat.focus({ preventScroll: true })
    } catch {
        void refresh()
    } finally {
        sending = false
    }
}
function escape(event: KeyboardEvent) {
    if (view.value && event.key === 'Escape') void respond('dismiss')
}
const menu = new MutationObserver(refresh)
onMounted(() => {
    menu.observe(cat, { attributes: true, attributeFilter: ['aria-expanded'] })
    window.addEventListener('pet-reminder', refresh)
    window.addEventListener('keydown', escape)
    void refresh()
})
onUnmounted(() => {
    generation++
    menu.disconnect()
    window.removeEventListener('pet-reminder', refresh)
    window.removeEventListener('keydown', escape)
})
</script>

<template>
    <div
        v-if="view"
        :key="view[0].token"
        class="bubble"
        :class="{ below: view[1].below }"
        :style="{
            left: view[1].x + 'px',
            top: view[1].y + 'px',
            width: view[1].width + 'px',
            '--tail': 'calc(50vw - ' + view[1].x + 'px)',
        }"
    >
        <div class="speech">
            <div role="status">
                <span class="time">
                    <ChecklistIcon v-if="view[0].kind === 'task'" />
                    <TargetIcon v-else-if="view[0].kind === 'habit'" />
                    <AgentIcon v-else-if="view[0].kind === 'approval'" />
                    <EyeIcon v-else-if="view[0].kind === 'break'" />
                    <AlarmClockIcon v-else />
                    {{ view[0].time }}
                </span>
                <button
                    v-if="view[0].kind === 'task' || view[0].kind === 'habit'"
                    class="subject"
                    :title="view[0].title"
                    @click="respond('open')"
                >
                    <span>{{ view[0].title }}</span><ArrowUpRightIcon />
                </button>
                <div v-else class="subject" :title="view[0].title">{{ view[0].title }}</div>
            </div>
            <button class="close" :aria-label="view[0].close" @click="respond('dismiss')"><CloseIcon /></button>
            <div class="actions">
                <button @click="respond(view[0].later ? 'later' : 'dismiss')">
                    {{ view[0].later || view[0].close }}
                </button>
                <button
                    v-if="view[0].complete"
                    class="primary"
                    @click="respond(view[0].kind === 'approval' ? 'open' : 'complete')"
                >
                    {{ view[0].complete }}
                </button>
            </div>
        </div>
    </div>
</template>

<style scoped>
.bubble {
    position: absolute;
    height: 120px;
    box-sizing: border-box;
    padding: 6px 6px 14px;
    pointer-events: auto;
    font-size: 13px;
    font-weight: 400;
    color: var(--zj-ink);
    user-select: none;
}
.bubble.below {
    padding-block: 14px 6px;
}
.speech {
    position: relative;
    box-sizing: border-box;
    height: 100%;
    padding: 7px 11px;
    border-radius: 17px;
    background: var(--zj-select-menu);
    box-shadow: 0 2px 6px color-mix(in srgb, var(--aye-rail) 32%, transparent);
    transform-origin: var(--tail) bottom;
}
.speech::after {
    content: '';
    position: absolute;
    bottom: -6px;
    left: clamp(20px, var(--tail) - 13px, 85%);
    width: 14px;
    height: 14px;
    background: inherit;
    transform: rotate(45deg);
    border-radius: 3px;
}
.below .speech {
    transform-origin: var(--tail) top;
}
.below .speech::after {
    top: -6px;
    bottom: auto;
}
.time,
.actions,
button {
    display: flex;
    align-items: center;
    gap: 5px;
}
.time {
    height: 20px;
    color: var(--zj-muted);
    font-size: 12px;
}
svg {
    inline-size: 15px;
    block-size: 15px;
}
.subject {
    height: 31px;
    line-height: 29px;
    text-overflow: ellipsis;
    overflow: hidden;
    white-space: nowrap;
    font-size: 15px;
}
button {
    background: var(--zj-control-track);
    color: inherit;
    cursor: pointer;
    font: inherit;
    font-size: 12px;
    border: 0;
    border-radius: 9px;
    padding: 4px 8px;
    min-height: 26px;
    justify-content: center;
}
button:hover {
    box-shadow: inset 0 0 0 1px var(--zj-muted);
}
button.subject {
    width: 100%;
    padding: 0;
    justify-content: flex-start;
    background: transparent;
    box-shadow: none;
}
.subject span {
    overflow: hidden;
    text-overflow: ellipsis;
}
button.subject svg {
    flex: none;
    color: var(--zj-muted);
}
button.subject:hover,
button.subject:hover svg {
    color: var(--zj-button-primary-surface);
}
button:focus-visible {
    outline: 2px solid var(--zj-ink);
}
.close {
    position: absolute;
    inset: 4px 6px auto auto;
    width: 26px;
    background: transparent;
    padding: 0;
}
.actions {
    margin-top: 5px;
}
.actions button {
    flex: auto;
    padding-inline: 5px;
    white-space: nowrap;
}
.primary {
    background: var(--zj-button-primary-surface);
    color: var(--zj-button-primary-ink);
}
@media (prefers-reduced-motion: no-preference) {
    .speech {
        animation: arrive 190ms ease-out;
    }
    @keyframes arrive {
        from {
            opacity: 0;
            transform: scale(0.92);
        }
    }
}
</style>
