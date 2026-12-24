<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { t } from '../../localization'
import {
    AppShell,
    IconRail,
    PageHeading,
    ProfileHeader,
    SearchField,
    SidebarNav,
    SidebarToggle,
    ZhijianIcons,
} from '../../ui'
import type { NavigationItem } from '../../ui'

const sections = computed(
    () =>
        ({
            home: {
                label: t('components.shell.workbench'),
                icon: ZhijianIcons.HomeIcon,
                items: [
                    {
                        id: 'overview',
                        label: t('components.shell.home'),
                        icon: ZhijianIcons.HomeIcon,
                        description: t('components.shell.homeDescription'),
                    },
                ],
            },
            library: {
                label: t('components.shell.library'),
                icon: ZhijianIcons.WorkspaceIcon,
                items: [
                    {
                        id: 'layouts',
                        label: t('components.shell.layout'),
                        icon: ZhijianIcons.SidebarToggleIcon,
                        description: t('components.shell.layoutDescription'),
                    },
                    {
                        id: 'inputs',
                        label: t('components.shell.inputs'),
                        icon: ZhijianIcons.ExploreIcon,
                        description: t('components.shell.inputsDescription'),
                    },
                ],
            },
            settings: {
                label: t('components.shell.settings'),
                icon: ZhijianIcons.SettingsIcon,
                items: [
                    {
                        id: 'appearance',
                        label: t('components.shell.appearance'),
                        icon: ZhijianIcons.SettingsIcon,
                        description: t('components.shell.appearanceDescription'),
                    },
                ],
            },
        }) as const,
)
const railItems = computed<readonly NavigationItem[]>(() => [
    { id: 'home', ...sections.value.home },
    { id: 'library', ...sections.value.library },
])
const sectionId = ref<keyof typeof sections.value>('library')
const selected = ref<string>(sections.value.library.items[0].id)
const sidebarOpen = ref(true)
const shell = useTemplateRef('previewShell')
const query = ref('')
const section = computed(() => sections.value[sectionId.value])
const page = computed(() => section.value.items.find((item) => item.id === selected.value) ?? section.value.items[0])
const groups = computed(() => {
    const term = sectionId.value === 'library' ? query.value.trim().toLowerCase() : ''
    const items = section.value.items.filter(({ label }) => label.toLowerCase().includes(term))
    return items.length ? [{ label: section.value.label, items }] : []
})

async function selectSection(id: string) {
    if (id !== 'home' && id !== 'library' && id !== 'settings') return
    if (sectionId.value !== id) {
        sectionId.value = id
        selected.value = sections.value[id].items[0].id
        query.value = ''
        sidebarOpen.value = true
        await nextTick()
        shell.value?.scrollSidebarToTop()
        return
    }
    sidebarOpen.value = true
}
</script>

<template>
    <div class="shell-example-frame">
        <AppShell
            ref="previewShell"
            class="shell-example"
            header-placement="content"
            content-tag="div"
            :sidebar-open="sidebarOpen"
            keep-sidebar-mounted
        >
            <template #rail>
                <IconRail
                    :model-value="sectionId"
                    :items="railItems"
                    :navigation-label="t('components.shell.mainNav')"
                    current-kind="location"
                    show-settings
                    :settings-label="t('components.shell.settingsButton')"
                    :settings-active="sectionId === 'settings'"
                    @select="selectSection"
                    @settings="selectSection('settings')"
                >
                    <template #brand><ZhijianIcons.WorkspaceIcon class="zj-icon" aria-hidden="true" /></template>
                </IconRail>
            </template>
            <template #header>
                <div class="preview-toolbar">
                    <SidebarToggle
                        :expanded="sidebarOpen"
                        :expand-label="t('components.shell.expand')"
                        :collapse-label="t('components.shell.collapse')"
                        @toggle="sidebarOpen = !sidebarOpen"
                    />
                    <ProfileHeader
                        v-if="sectionId === 'home' && !sidebarOpen"
                        :name="t('components.shell.user')"
                        compact
                    />
                    <span class="preview-window-controls" aria-hidden="true">
                        <ZhijianIcons.MinusIcon />
                        <ZhijianIcons.SquareIcon />
                        <ZhijianIcons.CloseIcon />
                    </span>
                </div>
            </template>
            <template #sidebar>
                <div class="preview-sidebar">
                    <ProfileHeader
                        v-if="sectionId === 'home'"
                        :name="t('components.shell.user')"
                        :description="t('components.shell.workspace')"
                    />
                    <SearchField
                        v-else-if="sectionId === 'library'"
                        v-model="query"
                        :label="t('components.shell.filter')"
                        :placeholder="t('components.shell.search')"
                    />
                    <SidebarNav
                        v-if="groups.length"
                        v-model="selected"
                        :groups="groups"
                        :label="t('components.shell.sidebar')"
                    />
                    <p v-else class="preview-empty" role="status">{{ t('components.shell.empty') }}</p>
                </div>
            </template>
            <div class="preview-content" aria-live="polite">
                <PageHeading
                    :key="page.id"
                    as="h2"
                    class="zj-enter"
                    :title="page.label"
                    :description="page.description"
                />
            </div>
        </AppShell>
    </div>
</template>

<style scoped>
.shell-example-frame {
    container-type: inline-size;
}
.shell-example {
    --zj-shell-height: 238px;
    --zj-shell-gap: 10px;
    --zj-shell-content-inset: 9px;
    --zj-shell-toolbar-gap: 4px;
    --zj-sidebar-width: clamp(112px, 33cqi, 190px);
    --zj-gutter-shadow: var(--zj-compact-shadow);
    --zj-rail-shadow: var(--zj-compact-shadow);
}
.preview-toolbar {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 30px;
    padding-block-start: 2px;
}
.preview-window-controls {
    display: flex;
    flex: none;
    gap: 12px;
    margin-inline-start: auto;
    color: var(--zj-display-muted);
}
.preview-window-controls svg {
    width: 12px;
    height: 12px;
    --zj-icon-stroke-width: 1.875;
}
.preview-sidebar {
    display: grid;
    gap: 12px;
    padding: 14px 10px;
}
.preview-empty {
    margin: 0;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption, 12px);
}
.preview-content {
    height: 100%;
    padding: clamp(10px, 4cqi, 22px);
    overflow: auto;
}
@container (width < 345px) {
    .shell-example {
        --zj-shell-gap: 6px;
        --zj-shell-content-inset: 6px;
        --zj-sidebar-width: 104px;
    }
    .preview-sidebar {
        padding-inline: 7px;
    }
    .preview-window-controls {
        gap: 5px;
    }
}
@container (width < 285px) {
    .preview-window-controls {
        display: none;
    }
}
</style>
