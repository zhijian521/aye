<script setup lang="ts">
import { t } from '../../localization'
import { SurfacePanel, ZhijianIcons } from '../../ui'
import type { ThemeId } from './theme-catalog'

defineProps<{ id: ThemeId; mode: string; scene: string; styles: Record<string, string> }>()
const tasks = ['plan', 'walk', 'plants'] as const
const notes = ['spring', 'book', 'coffee'] as const
const rows = [tasks, notes]
const bars = [2, 3, 4, 2, 5, 3, 6, 4, 3, 4, 6, 5]
const icons = [ZhijianIcons.HomeIcon, ZhijianIcons.ArchiveIcon, ZhijianIcons.NotebookIcon, ZhijianIcons.AgentIcon]
</script>

<template>
    <div
        class="scene zhijian-ui"
        :class="{ home: scene === 'home' }"
        :data-aye-swatch="id"
        :data-aye-mode="mode"
        :style="styles"
        role="img"
        :aria-label="t('settings.look.example')"
    >
        <aside>
            <span class="mark">A</span>
            <component
                :is="icon"
                v-for="(icon, index) in icons"
                :key="index"
                class="glyph"
                :class="{ current: ['home', 'archive', 'notes', 'agent'][index] === scene }"
            />
            <ZhijianIcons.SettingsIcon class="glyph bottom" />
        </aside>
        <div class="stage">
            <template v-if="scene === 'home'">
                <div class="brand">Aye</div>
                <div class="search">
                    <ZhijianIcons.SearchIcon class="zj-icon" />{{ t('settings.look.hint')
                    }}<ZhijianIcons.ArrowRightIcon class="send" />
                </div>
                <div class="shelves">
                    <SurfacePanel v-for="(list, i) of rows" :key="i">
                        <div class="row title">
                            <component
                                :is="i ? ZhijianIcons.NotebookIcon : ZhijianIcons.ChecklistIcon"
                                class="zj-icon"
                            />
                            {{ t(i ? 'settings.look.recent' : 'settings.look.today')
                            }}<span>{{ i ? '→' : '1 / 3' }}</span>
                        </div>
                        <div v-for="(item, j) in list" :key="item" class="row">
                            <ZhijianIcons.FileTextIcon v-if="i" class="zj-icon" />
                            <span v-else class="box" :class="{ done: j === 2 }">{{ j === 2 ? '✓' : '' }}</span>
                            <div :class="{ strike: !i && j === 2 }">{{ t(`settings.look.${item}`) }}</div>
                            <span>{{ (i ? ['12/08', '12/07', '12/06'] : ['10:00', '17:30', '08:20'])[j] }}</span>
                        </div>
                    </SurfacePanel>
                </div>
            </template>
            <SurfacePanel v-else-if="scene === 'archive'" class="sheet archive">
                <div class="row title">{{ t('settings.look.archiveTitle') }}<span>2026 · 12</span></div>
                <div class="stats">
                    <strong>48</strong>
                    <div class="bars">
                        <i v-for="(n, i) in bars" :key="i" :style="{ height: n * 15 + '%' }" />
                    </div>
                </div>
                <div v-for="(item, i) of tasks" :key="item" class="row line">
                    <ZhijianIcons.CircleCheckIcon class="zj-icon" />{{ t(`settings.look.${item}`)
                    }}<span>12 / 0{{ 8 - i }}</span>
                </div>
            </SurfacePanel>
            <SurfacePanel v-else-if="scene === 'notes'" class="sheet reading">
                <div class="row title">
                    <ZhijianIcons.NotebookIcon class="zj-icon" />{{ t('settings.look.spring') }}
                </div>
                <p>{{ t('settings.look.prose') }}</p>
                <blockquote>{{ t('settings.look.quote') }}</blockquote>
            </SurfacePanel>
            <SurfacePanel v-else class="sheet chat">
                <div class="row title"><ZhijianIcons.AgentIcon class="zj-icon" />Agent</div>
                <div class="bubble">{{ t('settings.look.prompt') }}</div>
                <p>{{ t('settings.look.answer') }}</p>
                <pre><span>// {{ t('settings.look.today') }}</span>
const done = tasks.filter(task =&gt; task.completed)</pre>
            </SurfacePanel>
        </div>
    </div>
</template>

<style scoped>
.scene {
    display: flex;
    height: 100%;
    width: 100%;
    min-height: 0;
    overflow: hidden;
    background-color: var(--zj-main-surface);
    background-image: var(--aye-canvas-finish, none);
    background-size: cover;
    container: scene / size;
}
.scene.home {
    background-size: var(--aye-home-size, cover);
    background-repeat: no-repeat;
    background-image: var(--aye-home-finish, var(--aye-canvas-finish, none));
}
aside {
    width: clamp(38px, 6.2cqw, 60px);
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 10px 0;
    gap: 5px;
    color: var(--zj-rail-icon, var(--zj-inverse-ink));
    background: var(--zj-rail-dark);
}
.mark {
    font: 400 22px/1.3 var(--zj-brand-font);
}
.glyph,
.send {
    width: 28px;
    height: 28px;
    padding: 6px;
    border-radius: 8px;
}
.current {
    background: var(--zj-rail-selected);
    color: var(--zj-rail-current-ink, var(--zj-inverse-ink));
}
.bottom {
    margin-top: auto;
}
.stage {
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    gap: 12px;
    flex-direction: column;
    padding: 14px 4%;
    min-width: 0;
}
.brand {
    color: var(--zj-display-ink);
    font: 400 clamp(30px, 5cqw, 52px)/1 var(--zj-brand-font);
    letter-spacing: -0.055em;
    text-shadow: var(--zj-display-shadow);
}
.search,
.row,
.stats {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
}
.search {
    width: 68%;
    font-size: var(--zj-text-control);
    background: var(--zj-select-menu);
    color: var(--zj-muted);
    padding: 4px 5px 4px 12px;
    border-radius: 11px;
    box-shadow: var(--zj-compact-shadow);
}
.send,
.done {
    background: var(--zj-button-primary-surface);
    color: var(--zj-button-primary-ink);
}
.send {
    margin-left: auto;
}
.shelves {
    display: grid;
    width: 100%;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 2cqw;
}
.surface-panel {
    --zj-panel-padding: clamp(12px, 2cqw, 24px);
    display: grid;
    gap: 10px;
}
.row {
    font-size: var(--zj-text-control);
}
.row div {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.row span:last-child {
    margin-inline-start: auto;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
}
.title {
    font-size: var(--zj-text-section);
}
.title svg,
.line svg {
    color: var(--zj-focus);
}
.box {
    flex: none;
    width: 13px;
    height: 13px;
    border: 1px solid currentColor;
    border-radius: 4px;
    text-align: center;
    font-size: 10px;
}
.strike {
    text-decoration: line-through;
    color: var(--zj-muted);
}
.sheet {
    width: min(95%, 680px);
    max-height: 100%;
    overflow: auto;
}
.reading,
.chat {
    font-family: var(--zj-reading-font, var(--zj-font));
    font-size: var(--zj-reading-size, 15px);
    line-height: var(--zj-reading-leading, 1.75);
}
.chat {
    font-size: var(--zj-text-body);
}
.reading .title {
    font-size: 1.25em;
}
p,
blockquote,
pre {
    margin: 0;
}
blockquote,
pre {
    padding: 8px 12px;
    background: var(--zj-control-track);
    border-inline-start: 3px solid var(--zj-focus);
}
pre {
    font:
        400 var(--zj-text-control)/1.6 Consolas,
        monospace;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
}
pre span {
    color: var(--zj-muted);
}
.bubble {
    justify-self: end;
    background: var(--zj-select-menu);
    padding: 6px 14px;
    border-radius: 12px 12px 2px 12px;
}
.stats strong {
    font-size: 36px;
}
.bars {
    height: 60px;
    flex: 1;
    display: flex;
    gap: 2%;
    align-items: end;
}
.bars i {
    flex: 1;
    border-radius: 3px;
    background: var(--zj-control-on);
    opacity: 0.7;
}
.line {
    border-block-start: 1px solid var(--zj-border);
    padding-top: 6px;
}
@media (max-height: 760px) {
    .stage {
        gap: 7px;
        padding-block: 6px;
    }
    .surface-panel {
        --zj-panel-padding: 9px;
        gap: 5px;
    }
    .glyph,
    .send {
        width: 24px;
        height: 24px;
        padding: 5px;
    }
    .brand {
        font-size: 27px;
    }
}
@container scene (width < 540px) {
    .shelves {
        grid-template-columns: 1fr;
    }
    .shelves > :last-child {
        display: none;
    }
    .search {
        width: 100%;
    }
}
@container scene (height < 225px) {
    .shelves .row:last-child {
        display: none;
    }
}
</style>
