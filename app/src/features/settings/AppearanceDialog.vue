<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { t } from '../../localization'
import { Button, ConfirmDialog, Dialog, SegmentedControl, ZhijianIcons } from '../../ui'
import { findPalette, palettes, type ThemeId } from './theme-catalog'
import { getDraft, saveAppearance, selectedTheme } from './theme-preferences'
import { colorRoles, type Swatches } from './theme-colors'
import { appearanceStyle, contrastChecks, defaults } from './theme-appearance'
import ThemeAdjustments from './ThemeAdjustments.vue'
import ThemeLibrary from './ThemeLibrary.vue'
import ThemeScene from './ThemeScene.vue'

const props = defineProps<{ originals: Swatches }>()
const emit = defineEmits<{ closed: []; saved: [] }>()
const open = ref(true)
const theme = ref<ThemeId>(selectedTheme.value)
const current = computed(() => findPalette(theme.value)!)
const original = computed(() => props.originals.get(theme.value)!.colors)
const scene = ref('home')
const scenes = computed(() =>
    (['home', 'archive', 'notes', 'agent'] as const).map((value) => ({
        value,
        label: t(`settings.look.${value}`),
    })),
)
const zoom = ref(false)
const zoomButton = useTemplateRef<InstanceType<typeof Button>>('zoomButton')
const drawer = ref(false)
const draft = ref(getDraft(theme.value))
const comparing = ref(false)
const resetting = ref(false)
const decision = ref(false)
const pending = ref<ThemeId>()
const failure = ref<'saveFailed' | 'partial' | 'newer'>()
const dirty = computed(() => {
    const saved = getDraft(theme.value)
    return (
        (Object.keys(defaults) as (keyof typeof defaults)[]).some((key) => draft.value[key] !== saved[key]) ||
        colorRoles.some((role) => draft.value.colors[role] !== saved.colors[role])
    )
})
const styles = computed(() =>
    appearanceStyle(theme.value, original.value, comparing.value ? { ...defaults, colors: {} } : draft.value),
)
const warning = computed(() => {
    const problem = contrastChecks(original.value, draft.value.colors).find((row) => row.ratio < row.minimum)
    if (!problem) return ''
    return t('settings.look.low', {
        role: t(problem.role === 'accent' ? 'settings.look.contrastFocus' : `settings.look.${problem.role}`),
        base: t(`settings.look.${problem.base}`),
        ratio: problem.ratio.toFixed(2),
    })
})
const status = computed(() => {
    if (failure.value) return t(`settings.look.${failure.value}`)
    return warning.value || (dirty.value ? t('settings.look.dirty') : '')
})
function beforeUnload(event: BeforeUnloadEvent) {
    event.preventDefault()
    event.returnValue = true
}
watch(
    draft,
    () => {
        comparing.value = false
        failure.value = undefined
    },
    { deep: true },
)
watch(dirty, (changed) => {
    if (changed) window.addEventListener('beforeunload', beforeUnload)
    else window.removeEventListener('beforeunload', beforeUnload)
})
onBeforeUnmount(() => window.removeEventListener('beforeunload', beforeUnload))
const compact = window.matchMedia('(max-width: 1000px)')
const narrow = ref(compact.matches)
function resize() {
    narrow.value = compact.matches
    drawer.value = false
}
compact.addEventListener('change', resize)
onBeforeUnmount(() => compact.removeEventListener('change', resize))

function select(id: ThemeId) {
    theme.value = id
    draft.value = getDraft(id)
    comparing.value = false
    failure.value = undefined
}
function choose(id: ThemeId) {
    drawer.value = false
    if (id === theme.value) return
    if (!dirty.value) return select(id)
    pending.value = id
    decision.value = true
}
function step(delta: number) {
    const index = palettes.indexOf(current.value)
    choose(palettes[(index + delta + palettes.length) % palettes.length].id)
}
function dismiss() {
    if (!zoom.value) return close()
    zoom.value = false
    void nextTick(() => zoomButton.value?.$el.focus({ preventScroll: true }))
}
function close() {
    if (!dirty.value) open.value = false
    else {
        pending.value = undefined
        decision.value = true
    }
}
async function finish(save: boolean, target?: ThemeId) {
    if (decision.value) {
        // Close the child first so the native dialog restores focus to the editor before it closes.
        decision.value = false
        await nextTick()
    }
    if (save) {
        const result = saveAppearance(theme.value, draft.value)
        if (result !== 'saved') {
            failure.value = result === 'failed' ? 'saveFailed' : result
            return
        }
        emit('saved')
    }
    if (target) select(target)
    else open.value = false
}

function resetAll() {
    draft.value = { ...defaults, colors: {} }
    resetting.value = false
    comparing.value = false
}
</script>

<template>
    <Dialog
        class="appearance"
        :open="open"
        :title="t('settings.look.manage')"
        size="viewport"
        :close-label="t('common.closeDialog')"
        @update:open="dismiss"
        @closed="emit('closed')"
    >
        <div class="studio" :class="{ zoom }">
            <div v-if="!narrow" v-show="!zoom" class="library-host">
                <ThemeLibrary :originals="originals" :selected="theme" @choose="choose" />
            </div>
            <div class="workspace-look">
                <div class="toolbar">
                    <Button v-if="narrow && !zoom" size="sm" aria-haspopup="dialog" @click="drawer = true">{{
                        t('settings.look.library')
                    }}</Button>
                    <h3>{{ t(`settings.theme.${theme}.label`) }}</h3>
                    <span class="description">{{ t(`settings.theme.${theme}.description`) }}</span>
                    <div class="tools">
                        <Button size="sm" variant="outline" :aria-label="t('settings.look.previous')" @click="step(-1)"
                            ><ZhijianIcons.ChevronLeftIcon class="zj-icon"
                        /></Button>
                        <Button size="sm" variant="outline" :aria-label="t('settings.look.next')" @click="step(1)"
                            ><ZhijianIcons.ChevronRightIcon class="zj-icon"
                        /></Button>
                    </div>
                </div>
                <section class="preview" :aria-label="t('settings.look.example')">
                    <ThemeScene :id="theme" :mode="current.mode" :styles="styles" :scene="scene" />
                    <div class="scene-tools">
                        <SegmentedControl v-model="scene" :options="scenes" :label="t('settings.look.example')" />
                        <Button
                            size="sm"
                            variant="ghost"
                            class="compare"
                            :aria-pressed="comparing"
                            @click="comparing = !comparing"
                        >
                            {{ t(comparing ? 'settings.look.back' : 'settings.look.compare') }}
                        </Button>
                        <Button ref="zoomButton" variant="ghost" size="sm" @click="zoom = !zoom">{{
                            t(zoom ? 'settings.look.shrink' : 'settings.look.zoom')
                        }}</Button>
                    </div>
                </section>
                <ThemeAdjustments v-show="!zoom" v-model="draft" :original="original" />
            </div>
        </div>
        <Dialog
            v-if="narrow"
            v-model:open="drawer"
            class="theme-drawer"
            :title="t('settings.look.library')"
            :close-label="t('common.closeDialog')"
        >
            <ThemeLibrary v-if="drawer" :originals="originals" :selected="theme" @choose="choose" />
        </Dialog>
        <ConfirmDialog
            v-model:open="resetting"
            :title="t('settings.look.restoreTitle')"
            :description="t('settings.look.resetHint')"
            :close-label="t('common.closeDialog')"
            :cancel-label="t('settings.look.cancel')"
            :confirm-label="t('settings.look.resetAll')"
            @confirm="resetAll"
        />
        <Dialog
            v-model:open="decision"
            class="save-confirm"
            :title="t('settings.look.unsaved')"
            :description="t('settings.look.unsavedHint')"
            :close-label="t('common.closeDialog')"
        >
            <p v-if="warning" role="alert">{{ warning }}</p>
            <template #footer>
                <div class="decision">
                    <Button variant="ghost" @click="finish(false, pending)">{{ t('settings.look.discard') }}</Button>
                    <Button autofocus @click="decision = false">{{ t('settings.look.continue') }}</Button>
                    <Button variant="primary" :disabled="!!warning" @click="finish(true, pending)">{{
                        t('settings.look.save')
                    }}</Button>
                </div>
            </template>
        </Dialog>
        <template #footer>
            <div class="buttons">
                <Button variant="ghost" size="sm" @click="resetting = true">
                    <template #icon><ZhijianIcons.ResetIcon class="zj-icon" /></template
                    >{{ t('settings.look.resetAll') }}
                </Button>
                <span :role="failure || warning ? 'alert' : 'status'">{{ status }}</span>
                <Button @click="close">{{ t('settings.look.cancel') }}</Button>
                <Button variant="primary" :disabled="!!warning" @click="finish(true)">{{
                    t('settings.look.save')
                }}</Button>
            </div>
        </template>
    </Dialog>
</template>

<style scoped>
.appearance.zj-dialog {
    max-width: 1480px;
}
.appearance > :deep(.zj-dialog-frame) {
    max-height: min(960px, 100dvh - 34px);
}
.appearance > :deep(.zj-dialog-frame > .zj-dialog-body) {
    padding: 0;
    overflow: hidden;
}
.studio {
    width: 100%;
    display: grid;
    grid-template-columns: minmax(342px, 34%) minmax(0, 1fr);
    min-height: 0;
}
.library-host {
    display: grid;
    min-height: 0;
    border-inline-end: 1px solid var(--zj-border);
}
.workspace-look {
    display: grid;
    min-width: 0;
    min-height: 0;
    grid-template-rows: auto minmax(264px, calc(100% - 326px)) minmax(0, 1fr);
    gap: 16px;
    padding: 18px clamp(18px, 2.4vw, 38px) 12px;
}
.toolbar,
.tools,
.buttons,
.scene-tools {
    display: flex;
    gap: 10px;
    align-items: center;
}
h3 {
    margin: 0;
    font-size: var(--zj-text-heading);
}
.description,
.buttons span {
    font-size: var(--zj-text-control);
    color: var(--zj-muted);
}
.description {
    padding-left: 12px;
    border-left: 1px solid var(--zj-border);
}
.tools {
    margin-left: auto;
    gap: 6px;
}
.tools :deep(.zj-button) {
    padding-inline: 6px;
}
.preview {
    display: grid;
    grid-template-rows: minmax(0, 1fr) auto;
    min-height: 0;
    overflow: hidden;
    border-radius: 14px;
    border: 1px solid var(--zj-border);
}
.scene-tools {
    padding: 7px 12px;
    justify-content: space-between;
    background: var(--zj-panel-quiet-background);
}
.buttons span {
    margin-inline-end: auto;
}
.buttons [role='alert'] {
    color: var(--zj-status-danger-ink);
}
.buttons > button {
    flex-shrink: 0;
}
.compare {
    margin-inline-start: auto;
}
.compare[aria-pressed='true'] {
    background: var(--zj-control-track);
}
.save-confirm :deep(.zj-dialog-body:empty) {
    display: none;
}
.save-confirm p {
    margin: 0;
    color: var(--zj-status-danger-ink);
}
.decision {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    justify-content: end;
}
.theme-drawer.zj-dialog {
    margin: auto auto auto 16px;
    width: min(410px, 90vw);
}
.theme-drawer :deep(.zj-dialog-body) {
    padding: 0;
}
.theme-drawer :deep(.library) {
    width: 100%;
    height: calc(100dvh - 112px);
}
.theme-drawer :deep(.tools h3) {
    display: none;
}
.studio.zoom {
    grid-template-columns: minmax(0, 1fr);
}
.zoom .workspace-look {
    grid-template-rows: auto minmax(0, 1fr);
}
@media (max-width: 1000px) {
    .studio {
        grid-template-columns: minmax(0, 1fr);
    }
}
@media (max-height: 760px) {
    .workspace-look {
        grid-template-rows: auto minmax(222px, calc(100% - 232px)) minmax(0, 1fr);
        gap: 8px;
        padding: 10px 16px 6px;
    }
    .appearance > :deep(.zj-dialog-frame > :is(.zj-dialog-footer, .zj-dialog-header)) {
        padding: 8px 14px;
    }
    .scene-tools {
        padding-block: 4px;
    }
}
@media (max-width: 740px) {
    .description {
        display: none;
    }
}
</style>
