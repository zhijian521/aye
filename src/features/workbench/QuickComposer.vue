<script setup lang="ts">
import { useId } from 'vue'
import { t } from '../../localization'
import { Button, IconButton, InlineNotice, SelectField, SurfacePanel, ZhijianIcons } from '../../ui'
import { useQuickComposer, type ComposerProps } from './useQuickComposer'

const props = defineProps<ComposerProps>()
const emit = defineEmits<{ done: [] }>()
const resultsId = useId()
const {
    query,
    mode,
    local,
    resume,
    showing,
    results,
    cursor,
    engine,
    sources,
    development,
    projectOptions,
    selected,
    busy,
    unavailable,
    action,
    placeholder,
    error,
    changeMode,
    changeEngine,
    selectProject,
    submit,
    keydown,
    onFocusOut,
    suggest,
    clearQuery,
    runRow,
    focus,
    focusLocal,
} = useQuickComposer(props, () => emit('done'))
defineExpose({ focus, focusLocal })
</script>

<template>
    <div ref="root" class="home-composer" :class="{ floating }" @focusout="onFocusOut">
        <form
            class="search-form"
            :role="mode === 'search' ? 'search' : 'group'"
            :aria-label="t('home.searchRegion')"
            @submit.prevent="submit"
        >
            <textarea
                ref="input"
                v-model="query"
                rows="1"
                :role="mode === 'search' ? 'searchbox' : undefined"
                :aria-label="mode === 'search' ? t('home.search') : placeholder"
                :placeholder="placeholder"
                maxlength="16000"
                :aria-controls="showing ? resultsId : undefined"
                :aria-activedescendant="results[cursor] ? resultsId + '-' + cursor : undefined"
                @keydown="keydown"
                @click="suggest"
            />
            <IconButton
                v-if="query"
                class="clear"
                size="sm"
                :label="t('common.clear')"
                :icon="ZhijianIcons.CloseIcon"
                @click="clearQuery"
            />
            <div class="toolbar">
                <div class="modes" role="group" :aria-label="t('home.inputMode')">
                    <IconButton
                        :icon="ZhijianIcons.SearchIcon"
                        :label="t('home.webMode')"
                        :aria-pressed="mode === 'search'"
                        @click="changeMode('search')"
                    />
                    <Button
                        variant="ghost"
                        class="chat-mode"
                        :aria-label="t('agent.chat.title')"
                        :aria-pressed="mode === 'chat'"
                        @click="changeMode('chat')"
                    >
                        <svg
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.7"
                            stroke-linejoin="round"
                            stroke-linecap="round"
                            aria-hidden="true"
                        >
                            <path
                                d="M4 20.5v-4a8 8 0 0 1-1.5-4.7A9.1 8.3 0 0 1 12 3.5a9.1 8.3 0 1 1-4.3 15.6Z"
                                fill="currentColor"
                                fill-opacity=".14"
                            />
                            <path d="M8 10.5h8m-8 3.4h5" />
                        </svg>
                    </Button>
                    <IconButton
                        :icon="ZhijianIcons.AgentIcon"
                        label="Agent"
                        :aria-pressed="mode === 'agent'"
                        @click="changeMode('agent')"
                    />
                </div>
                <div
                    v-if="!unavailable"
                    class="picker"
                    :class="{ 'engine-picker': mode === 'search' }"
                    @focusin="showing = false"
                >
                    <template v-if="mode === 'search'">
                        <img v-if="!local" class="engine-icon" :src="engine.icon" alt="" />
                        <span v-else class="engine-icon local-icon" aria-hidden="true"></span>
                        <SelectField
                            :label="t('settings.searchEngine')"
                            :options="sources"
                            truncate
                            :model-value="local ? 'local' : searchEngine"
                            @update:model-value="changeEngine"
                        />
                    </template>
                    <template v-else-if="mode === 'agent' && development">
                        <SelectField
                            v-if="development.options.length"
                            :label="t('agent.projects.savedProjects')"
                            :model-value="selected"
                            :options="projectOptions"
                            :disabled="busy"
                            truncate
                            @update:model-value="selectProject"
                        />
                        <Button v-else variant="ghost" :disabled="busy" @click="selectProject('choose')">
                            {{ t(busy ? 'agent.projects.loading' : 'agent.projects.choose') }}
                        </Button>
                    </template>
                    <SelectField
                        v-else-if="launcher.chat?.current"
                        :label="t('agent.chat.title')"
                        :model-value="resume ? 'resume' : 'new'"
                        :options="[
                            { value: 'new', label: t('agent.chat.fresh') },
                            { value: 'resume', label: launcher.chat.current },
                        ]"
                        truncate
                        @update:model-value="resume = $event === 'resume'"
                    />
                    <span v-else class="fresh">{{ t('agent.chat.fresh') }}</span>
                </div>
                <Button
                    class="search-submit"
                    variant="primary"
                    type="submit"
                    :disabled="busy || unavailable"
                    :aria-label="action"
                    :title="action"
                >
                    <template #icon><ZhijianIcons.ArrowUpIcon class="zj-icon" aria-hidden="true" /></template>
                </Button>
            </div>
        </form>
        <SurfacePanel
            v-if="showing"
            :id="resultsId"
            class="results"
            :role="results.length ? 'listbox' : 'status'"
            :aria-label="t('home.results')"
        >
            <button
                v-for="(row, i) in results"
                :id="resultsId + '-' + i"
                :key="row.id"
                type="button"
                role="option"
                tabindex="-1"
                :aria-selected="i === cursor"
                @mousedown.prevent
                @click="runRow(row)"
            >
                <img v-if="row.image" class="engine-icon" :src="row.image" alt="" />
                <component v-else :is="row.icon" class="zj-icon" aria-hidden="true" />
                <span>{{ row.label }}</span><small>{{ row.kind }}</small>
            </button>
            <p v-if="!results.length">{{ t('home.noResults') }}</p>
        </SurfacePanel>
        <p v-if="unavailable" class="hint" role="status">
            {{ t(mode === 'chat' ? 'agent.chat.desktop' : 'agent.projects.desktop') }}
        </p>
        <InlineNotice v-else-if="error || (mode === 'agent' && development?.error)" tone="warning" role="alert">{{
            error || development?.error
        }}</InlineNotice>
    </div>
</template>

<style scoped>
.home-composer {
    position: relative;
    z-index: 2;
    inline-size: min(100%, 720px);
    text-align: start;
}
.search-form {
    display: grid;
    position: relative;
    gap: 10px;
    padding: 16px 14px 12px;
    border: 1px solid transparent;
    border-color: var(--zj-panel-edge, transparent);
    border-radius: calc(var(--zj-radius) + 10px);
    background-color: var(--aye-home-search, var(--zj-select-menu));
    box-shadow: var(--zj-panel-shadow, var(--zj-panel-raised-shadow));
}
.search-form:focus-within {
    outline: 2px solid var(--zj-outline-edge, var(--zj-focus));
}
textarea {
    field-sizing: content;
    resize: none;
    inline-size: 100%;
    min-inline-size: 0;
    min-block-size: 2.6em;
    max-block-size: 7em;
    padding: 2px 32px 2px 7px;
    border: 0;
    outline: none;
    font: inherit;
    font-size: var(--zj-text-section);
    line-height: 1.55;
    color: inherit;
    background: transparent;
    user-select: text;
}
textarea::placeholder {
    color: var(--zj-ui-muted);
}
.search-form .zj-button.clear {
    position: absolute;
    inset: 12px 14px auto auto;
}
.toolbar,
.modes {
    display: flex;
    align-items: center;
    gap: var(--zj-space-sm);
    min-inline-size: 0;
}
.modes {
    --mode-size: 34px;
    flex: none;
    gap: 3px;
    margin-inline-end: auto;
    padding: 3px;
    border-radius: var(--zj-radius);
    background: var(--zj-control-track);
    box-shadow: var(--zj-inset-shadow);
}
.modes .zj-button {
    --zj-button-label-offset: 0px;
    position: relative;
    inline-size: var(--mode-size);
    block-size: var(--mode-size);
    min-block-size: 0;
    padding: 0;
    border-radius: var(--zj-control-radius-inner);
    color: var(--zj-ui-muted);
}
.modes :deep(svg) {
    width: 17px;
    height: 17px;
}
.modes .zj-button[aria-pressed='false']:hover {
    color: var(--zj-ink);
    background: transparent;
}
.modes .zj-button[aria-pressed='true'] {
    color: var(--zj-control-selected-ink, var(--zj-ink));
    background-color: var(--zj-control-selected, var(--zj-button-secondary-surface));
    background-image: var(--zj-control-selected-light, var(--zj-button-secondary-light));
    box-shadow: var(--zj-control-selected-shadow, var(--zj-button-secondary-shadow));
}
.modes .zj-button:is(:hover, :focus-visible)::after {
    content: attr(aria-label);
    position: absolute;
    inset-block-end: calc(100% + 6px);
    padding: 4px 9px;
    border-radius: var(--zj-control-radius-inner);
    background: var(--zj-inverse-surface);
    color: var(--zj-inverse-ink);
    font-size: var(--zj-text-caption);
    white-space: nowrap;
    pointer-events: none;
}
.fresh {
    color: var(--zj-ui-muted);
    font-size: var(--zj-text-control);
}
.picker {
    display: flex;
    align-items: center;
    min-inline-size: 0;
    max-inline-size: min(43%, 16rem);
}
.picker :deep(.zj-field-label) {
    position: absolute;
    clip-path: inset(50%);
    width: 1px;
    height: 1px;
    overflow: hidden;
}
.toolbar .picker :deep(select.zj-field-control) {
    field-sizing: content;
    padding-inline: 9px 26px;
    background: transparent;
    box-shadow: none;
    border: 0;
    font-size: var(--zj-text-control);
}
.toolbar .picker :deep(select.zj-field-control:is(:hover, :focus-visible, :open)) {
    background-color: var(--zj-row-hover);
}
.engine-picker {
    position: relative;
}
.engine-icon {
    flex: none;
    inline-size: 17px;
    block-size: 17px;
}
.engine-picker .engine-icon {
    position: absolute;
    inset-inline-start: 10px;
    z-index: 1;
    pointer-events: none;
}
.engine-picker .local-icon,
.engine-picker :deep(option[value='local']::after) {
    mask: url('./engines/local.svg') center / contain no-repeat;
    background-color: var(--zj-button-primary-surface);
}
.toolbar .engine-picker :deep(select.zj-field-control) {
    padding-inline-start: 34px;
}
@supports (appearance: base-select) and selector(::picker(select)) {
    .engine-picker :deep(option) {
        justify-content: start;
        gap: 8px;
        padding-inline: 24px 12px;
        white-space: nowrap;
    }
    .engine-picker :deep(option[value='google']) {
        --engine-mark: url('./engines/google.svg');
    }
    .engine-picker :deep(option[value='bing']) {
        --engine-mark: url('./engines/bing.svg');
    }
    .engine-picker :deep(option[value='duckduckgo']) {
        --engine-mark: url('./engines/duckduckgo.svg');
    }
    .engine-picker :deep(option::after) {
        content: '';
        order: -1;
        flex: none;
        inline-size: 16px;
        block-size: 16px;
        background-image: var(--engine-mark, none);
        background-size: contain;
        background-repeat: no-repeat;
    }
}
.search-submit {
    --zj-button-label-offset: 0px;
    flex: none;
    inline-size: 37px;
    block-size: 37px;
    padding: 0;
    border-radius: 50%;
}
.search-submit .zj-icon {
    inline-size: 20px;
    block-size: 20px;
}
.results {
    --zj-panel-padding: 6px;
    --zj-panel-background: var(--zj-select-menu);
    --zj-panel-shadow: var(--zj-popup-shadow);
    position: absolute;
    inset: calc(100% + 7px) 0 auto;
    max-block-size: min(17rem, 42vh);
    overflow: auto;
}
.floating {
    display: flex;
    flex-direction: column;
    max-block-size: 72dvh;
}
.floating .search-form {
    flex: none;
    background: transparent;
    box-shadow: none;
}
.floating .search-form:focus-within {
    outline: none;
}
.floating .results {
    --zj-panel-shadow: none;
    --zj-panel-background: transparent;
    --zj-panel-radius: 0;
    --zj-panel-padding: 8px;
    position: relative;
    inset: auto;
    min-block-size: 0;
    max-block-size: 45dvh;
    border: 0;
    border-block-start: 1px solid var(--zj-border);
    overscroll-behavior: contain;
}
.floating [role='alert'] {
    margin: 0 14px 12px;
}
.results button {
    display: flex;
    align-items: center;
    gap: 12px;
    inline-size: 100%;
    padding: 10px;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: start;
    border: 0;
    border-radius: var(--zj-control-radius-inner);
}
.results button[aria-selected='true'],
.results button:hover {
    background: var(--zj-row-hover);
}
.results span {
    flex: 1;
    white-space: nowrap;
    text-overflow: ellipsis;
    overflow: hidden;
}
.results small,
.results p,
.hint {
    color: var(--zj-ui-muted);
    font-size: var(--zj-text-caption);
}
.hint,
.results p {
    text-align: center;
    margin: 6px 0;
}
@media (height < 740px) {
    .search-form {
        padding-block: 12px 9px;
        gap: 6px;
    }
    .search-form textarea {
        min-block-size: 1.8em;
    }
}
@container workbench-home (width < 36rem) {
    .search-form {
        padding: 12px 10px 9px;
        gap: 5px;
    }
    .modes {
        --mode-size: 32px;
    }
    textarea {
        min-block-size: 2.15em;
    }
    .toolbar {
        gap: 4px;
    }
}
@media (min-width: 1600px) and (min-height: 900px) {
    .home-composer {
        inline-size: min(100%, 840px);
    }
}
@media (forced-colors: active) {
    .modes [aria-pressed='true'] {
        outline: 1px solid Highlight;
    }
}
</style>
