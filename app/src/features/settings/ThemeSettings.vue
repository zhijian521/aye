<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, useId, useTemplateRef } from 'vue'
import { t } from '../../localization'
import { Button, SectionHeader, SurfacePanel, ZhijianIcons } from '../../ui'
import { findPalette, palettes } from './theme-catalog'
import { selectedTheme, setTheme } from './theme-preferences'
import { colorRoles, readSwatches, roleVariables, type Swatches } from './theme-colors'

const AppearanceDialog = shallowRef<(typeof import('./AppearanceDialog.vue'))['default']>()
const loading = ref(false)
const loadFailed = ref(false)
const grid = useTemplateRef<HTMLElement>('grid')
const originals = shallowRef<Swatches>()
const editing = ref(false)
onMounted(() => {
    if (grid.value) originals.value = readSwatches(grid.value)
})
const sessionOnly = ref(false)
async function open() {
    if (loading.value || editing.value) return
    loading.value = true
    loadFailed.value = false
    try {
        AppearanceDialog.value ??= (await import('./AppearanceDialog.vue')).default
        editing.value = true
    } catch {
        loadFailed.value = true
    } finally {
        loading.value = false
    }
}

const id = useId()
const active = computed(() => findPalette(selectedTheme.value) ?? palettes[0])
</script>

<template>
    <SurfacePanel as="section" variant="raised" class="theme-settings" :aria-labelledby="id">
        <SectionHeader :heading-id="id" :title="t('settings.theme')" :description="t('settings.themeHint')">
            <template #actions>
                <span class="active-caption">{{
                    t('settings.activeTheme', { number: active.no, theme: t(`settings.theme.${active.id}.label`) })
                }}</span>
                <Button size="sm" aria-haspopup="dialog" :loading="loading" @click="open">{{
                    t('settings.look.manage')
                }}</Button>
            </template>
        </SectionHeader>
        <p v-if="loadFailed" role="alert">{{ t('settings.look.loadFailed') }}</p>
        <p v-if="sessionOnly" role="status">{{ t('settings.look.session') }}</p>
        <div ref="grid" class="theme-grid" role="radiogroup" :aria-labelledby="id">
            <label v-for="theme in palettes" :key="theme.id" class="theme-label">
                <input
                    class="zj-choice-input"
                    type="radio"
                    :name="id"
                    :checked="selectedTheme === theme.id"
                    :aria-label="theme.no + ' ' + t(`settings.theme.${theme.id}.label`)"
                    :aria-describedby="id + '-' + theme.id"
                    @change="sessionOnly = !setTheme(theme.id)"
                />
                <span class="theme-tile zj-choice-indicator">
                    <span
                        class="theme-swatch zhijian-ui"
                        :data-aye-swatch="theme.id"
                        :data-aye-mode="theme.mode"
                        aria-hidden="true"
                    >
                        <span class="swatch-canvas" :style="{ backgroundImage: originals?.get(theme.id)?.image }" />
                        <span class="swatch-strip">
                            <i
                                v-for="role of colorRoles"
                                :key="role"
                                :style="{ backgroundColor: 'var(' + roleVariables[role] + ')' }"
                            />
                        </span>
                    </span>
                    <span class="theme-caption"
                        ><span class="plate-no">{{ theme.no }}</span
                        ><span>{{ t(`settings.theme.${theme.id}.label`) }}</span>
                        <ZhijianIcons.CheckIcon
                            v-if="selectedTheme === theme.id"
                            aria-hidden="true"
                            class="active-check"
                        />
                    </span>
                    <span class="theme-detail" :id="id + '-' + theme.id">{{
                        t(`settings.theme.${theme.id}.description`)
                    }}</span>
                </span>
            </label>
        </div>
    </SurfacePanel>
    <AppearanceDialog
        v-if="editing && AppearanceDialog && originals"
        :originals="originals"
        @closed="editing = false"
        @saved="sessionOnly = false"
    />
</template>

<style scoped>
.theme-settings {
    --zj-section-heading-size: var(--zj-text-section);
    container: theme-settings / inline-size;
    display: grid;
    gap: var(--zj-space-lg);
}
.active-caption,
.theme-detail,
.plate-no {
    font-size: var(--zj-text-caption);
    color: var(--zj-muted);
}
.theme-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--zj-space-sm);
}
.theme-label {
    display: grid;
    position: relative;
    cursor: pointer;
    min-inline-size: 0;
}
.theme-tile {
    display: grid;
    align-content: start;
    gap: var(--zj-space-xs);
    padding: var(--zj-space-sm);
    border: 1px solid transparent;
    border-radius: var(--zj-radius);
    background: var(--zj-panel-quiet-background);
    transition: background-color var(--zj-motion-fast) ease-out;
}
.theme-label:hover .theme-tile {
    background: var(--zj-menu-hover);
}
.theme-label input:checked + .theme-tile {
    border-color: var(--zj-outline-edge);
    box-shadow: var(--zj-inset-shadow);
}
.theme-caption {
    display: flex;
    align-items: center;
    font-size: var(--zj-text-control);
    gap: var(--zj-space-xs);
}
.plate-no {
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.08em;
}
.active-check {
    margin-inline-start: auto;
    width: 14px;
    height: 14px;
    color: var(--zj-focus);
}
.theme-detail {
    overflow-wrap: anywhere;
}
@container theme-settings (width >= 20rem) {
    .theme-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
    }
}
@container theme-settings (width >= 42rem) {
    .theme-grid {
        grid-template-columns: repeat(4, minmax(0, 1fr));
    }
}
.theme-swatch {
    display: grid;
    gap: 6px;
    background: var(--zj-surface);
    border-radius: var(--zj-control-radius-inner);
}
.swatch-canvas {
    aspect-ratio: 2.4;
    width: 100%;
    background-color: var(--zj-main-surface);
    background-size: 100% 100%;
    border-radius: inherit;
}
.swatch-strip {
    display: flex;
    gap: 3px;
}
.swatch-strip i {
    flex: 1;
    height: 10px;
    border-radius: 3px;
    border: 1px solid var(--zj-border);
}
@media (forced-colors: active) {
    .theme-label input:checked + .theme-tile {
        border-color: Highlight;
    }
}
</style>
