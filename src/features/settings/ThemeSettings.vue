<script setup lang="ts">
import { computed, useId } from 'vue'
import { t } from '../../localization'
import { SectionHeader, SurfacePanel, ZhijianIcons } from '../../ui'
import { findPalette, palettes } from './theme-catalog'
import { selectedTheme, setTheme } from './theme-preferences'

const id = useId()
const active = computed(() => findPalette(selectedTheme.value) ?? palettes[0])
</script>

<template>
  <SurfacePanel as="section" variant="raised" class="theme-settings" :aria-labelledby="id">
    <SectionHeader :heading-id="id" :title="t('settings.theme')" :description="t('settings.themeHint')">
      <template #actions>
        <span class="active-caption">{{ t('settings.activeTheme', { number: active.no, theme: t(`settings.theme.${active.id}.label`) }) }}</span>
      </template>
    </SectionHeader>
    <div class="theme-grid" role="radiogroup" :aria-labelledby="id">
      <label v-for="theme in palettes" :key="theme.id" class="theme-label">
        <input class="zj-choice-input" type="radio" :name="id" :checked="selectedTheme === theme.id"
          :aria-label="theme.no + ' ' + t(`settings.theme.${theme.id}.label`)" :aria-describedby="id + '-' + theme.id" @change="setTheme(theme.id)">
        <span class="theme-tile zj-choice-indicator">
          <span class="theme-swatch zhijian-ui" :data-aye-swatch="theme.id" :data-aye-mode="theme.mode" aria-hidden="true">
            <span class="swatch-rail"><i></i><i></i><i></i></span>
            <span class="swatch-canvas"><span class="swatch-word">Aye</span><span class="swatch-rule"></span>
              <span class="swatch-shelf"><i></i><i></i></span>
            </span>
          </span>
          <span class="theme-caption"><span class="plate-no">{{ theme.no }}</span><span>{{ t(`settings.theme.${theme.id}.label`) }}</span>
            <ZhijianIcons.CheckIcon v-if="selectedTheme === theme.id" aria-hidden="true" class="active-check" />
          </span>
          <span class="theme-detail" :id="id + '-' + theme.id">{{ t(`settings.theme.${theme.id}.description`) }}</span>
        </span>
      </label>
    </div>
  </SurfacePanel>
</template>

<style scoped>
.theme-settings { --zj-section-heading-size: var(--zj-text-section); container: theme-settings / inline-size; display: grid; gap: var(--zj-space-lg); }
.active-caption, .theme-detail, .plate-no { font-size: var(--zj-text-caption); color: var(--zj-muted); }
.theme-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--zj-space-sm); }
.theme-label { display: grid; position: relative; cursor: pointer; min-inline-size: 0; }
.theme-tile { display: grid; align-content: start; gap: var(--zj-space-xs); padding: var(--zj-space-sm); border: 1px solid transparent; border-radius: var(--zj-radius); background: var(--zj-panel-quiet-background); transition: background-color var(--zj-motion-fast) ease-out; }
.theme-label:hover .theme-tile { background: var(--zj-menu-hover); }
.theme-label input:checked + .theme-tile { border-color: var(--zj-outline-edge); box-shadow: var(--zj-inset-shadow); }
.theme-caption { display: flex; align-items: center; font-size: var(--zj-text-control); gap: var(--zj-space-xs); }
.plate-no { font-variant-numeric: tabular-nums; letter-spacing: .08em; }
.active-check { margin-inline-start: auto; width: 14px; height: 14px; color: var(--zj-focus); }
.theme-detail { overflow-wrap: anywhere; }
@container theme-settings (width >= 20rem) { .theme-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@container theme-settings (width >= 42rem) { .theme-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
/* Miniature print of the real UI: rail key, wordmark, search trough and two floating panels. */
.theme-swatch { display: grid; grid-template-columns: 17% 1fr; block-size: 4.75rem; gap: 3px; padding: 3px; border-radius: var(--zj-control-radius-inner); background: var(--zj-surface); box-shadow: var(--zj-inset-shadow); }
.swatch-rail { display: grid; place-content: start center; gap: 5px; padding-block: 8px; background: var(--zj-rail-dark); border-radius: 4px; }
.swatch-rail i { inline-size: 7px; height: 2px; justify-self: center; background: var(--zj-inverse-ink); opacity: .62; }
.swatch-rail i:first-child { inline-size: 10px; height: 8px; border-radius: 2px; background: var(--zj-rail-selected); opacity: 1; }
.swatch-canvas {
  display: grid;
  grid-template-rows: auto 4px minmax(0, 1fr);
  align-content: center;
  justify-items: center;
  gap: 3px;
  min-width: 0;
  border-radius: 4px;
  padding: 4px 7px;
  background-color: var(--zj-main-surface);
  background-image: var(--aye-home-finish, var(--aye-canvas-finish, none));
}
.swatch-word { font-size: 16px; line-height: 1; letter-spacing: -.05em; color: var(--zj-display-ink); }
.swatch-rule { width: 69%; border-radius: 2px; background: var(--zj-button-primary-surface); }
.swatch-shelf { display: grid; width: 100%; gap: 4px; grid-template-columns: 1fr .8fr; padding-block-start: 4px; }
.swatch-shelf i { border-radius: 3px; background: var(--zj-surface); box-shadow: var(--zj-compact-shadow); }
.swatch-shelf i + i { background: var(--zj-glow); }
@media (forced-colors: active) { .theme-label input:checked + .theme-tile { border-color: Highlight; } }
</style>
