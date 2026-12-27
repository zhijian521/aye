import { computed, ref, shallowRef } from 'vue'

import { t } from '../../localization'

import { ZhijianIcons } from '../../ui'
import type { NavigationGroup, NavigationItem } from '../../ui'

type CatalogItem = NavigationItem & { detail: string }

const controlExamples = {
    Button: {
        id: 'Button',
        get label() {
            return t('components.Button.label')
        },
        icon: ZhijianIcons.StatusIcon,
        get detail() {
            return t('components.Button.detail')
        },
    },
    SegmentedControl: {
        id: 'SegmentedControl',
        get label() {
            return t('components.SegmentedControl.label')
        },
        icon: ZhijianIcons.SharedProjectsIcon,
        get detail() {
            return t('components.SegmentedControl.detail')
        },
    },
    Kbd: {
        id: 'Kbd',
        get label() {
            return t('components.Kbd.label')
        },
        icon: ZhijianIcons.StatusIcon,
        get detail() {
            return t('components.Kbd.detail')
        },
    },
    Switch: {
        id: 'Switch',
        get label() {
            return t('components.Switch.label')
        },
        icon: ZhijianIcons.DashboardIcon,
        get detail() {
            return t('components.Switch.detail')
        },
    },
    SelectField: {
        id: 'SelectField',
        get label() {
            return t('components.SelectField.label')
        },
        icon: ZhijianIcons.ExploreIcon,
        get detail() {
            return t('components.SelectField.detail')
        },
    },
    TextField: {
        id: 'TextField',
        get label() {
            return t('components.TextField.label')
        },
        icon: ZhijianIcons.WorkspaceIcon,
        get detail() {
            return t('components.TextField.detail')
        },
    },
    Checkbox: {
        id: 'Checkbox',
        get label() {
            return t('components.Checkbox.label')
        },
        icon: ZhijianIcons.SharedProjectsIcon,
        get detail() {
            return t('components.Checkbox.detail')
        },
    },
} as const satisfies Record<string, CatalogItem>

export type ControlExampleId = keyof typeof controlExamples

export function isControlExample(id: string): id is ControlExampleId {
    return Object.hasOwn(controlExamples, id)
}

interface CatalogGroup extends NavigationItem {
    id: keyof typeof categoryLabels
    section: keyof typeof directorySections
    description: string
    items: readonly CatalogItem[]
}

const directorySections = { basics: 'nav.componentBasics', resources: 'nav.componentResources' } as const
const categoryLabels = {
    navigation: 'nav.componentNavigation',
    controls: 'nav.componentControls',
    content: 'nav.componentContent',
    feedback: 'nav.componentFeedback',
    charts: 'nav.componentCharts',
    patterns: 'nav.componentPatterns',
    icons: 'nav.componentIcons',
} as const

export const componentGroups: readonly CatalogGroup[] = [
    {
        id: 'navigation',
        section: 'basics',
        get label() {
            return t(categoryLabels.navigation)
        },
        icon: ZhijianIcons.SidebarToggleIcon,
        get description() {
            return t('components.category.navigation')
        },
        items: [
            {
                id: 'AppShell',
                get label() {
                    return t('components.AppShell.label')
                },
                icon: ZhijianIcons.SidebarToggleIcon,
                get detail() {
                    return t('components.AppShell.detail')
                },
            },
            {
                id: 'IconRail',
                get label() {
                    return t('components.IconRail.label')
                },
                icon: ZhijianIcons.HomeIcon,
                get detail() {
                    return t('components.IconRail.detail')
                },
            },
            {
                id: 'RailFlyout',
                get label() {
                    return t('components.RailFlyout.label')
                },
                icon: ZhijianIcons.SidebarToggleIcon,
                get detail() {
                    return t('components.RailFlyout.detail')
                },
            },
            {
                id: 'ActionMenu',
                get label() {
                    return t('components.ActionMenu.label')
                },
                icon: ZhijianIcons.ReviewIcon,
                get detail() {
                    return t('components.ActionMenu.detail')
                },
            },
            {
                id: 'SidebarNav',
                get label() {
                    return t('components.SidebarNav.label')
                },
                icon: ZhijianIcons.DashboardIcon,
                get detail() {
                    return t('components.SidebarNav.detail')
                },
            },
            {
                id: 'SidebarToggle',
                get label() {
                    return t('components.SidebarToggle.label')
                },
                icon: ZhijianIcons.SidebarToggleIcon,
                get detail() {
                    return t('components.SidebarToggle.detail')
                },
            },
            {
                id: 'Tabs',
                get label() {
                    return t('components.Tabs.label')
                },
                icon: ZhijianIcons.SharedProjectsIcon,
                get detail() {
                    return t('components.Tabs.detail')
                },
            },
            {
                id: 'Pagination',
                get label() {
                    return t('components.Pagination.label')
                },
                icon: ZhijianIcons.ReviewIcon,
                get detail() {
                    return t('components.Pagination.detail')
                },
            },
            {
                id: 'DocumentTree',
                get label() {
                    return t('components.DocumentTree.label')
                },
                icon: ZhijianIcons.FolderOpenIcon,
                get detail() {
                    return t('components.DocumentTree.detail')
                },
            },
        ],
    },
    {
        id: 'controls',
        section: 'basics',
        get label() {
            return t(categoryLabels.controls)
        },
        icon: ZhijianIcons.SharedProjectsIcon,
        get description() {
            return t('components.category.controls')
        },
        items: [
            controlExamples.Button,
            {
                id: 'IconButton',
                get label() {
                    return t('components.IconButton.label')
                },
                icon: ZhijianIcons.UpdatesIcon,
                get detail() {
                    return t('components.IconButton.detail')
                },
            },
            controlExamples.SegmentedControl,
            controlExamples.Kbd,
            {
                id: 'SearchField',
                get label() {
                    return t('components.SearchField.label')
                },
                icon: ZhijianIcons.ExploreIcon,
                get detail() {
                    return t('components.SearchField.detail')
                },
            },
            controlExamples.TextField,
            controlExamples.SelectField,
            controlExamples.Switch,
            {
                id: 'DateTimeField',
                get label() {
                    return t('components.DateTimeField.label')
                },
                icon: ZhijianIcons.WorkspaceIcon,
                get detail() {
                    return t('components.DateTimeField.detail')
                },
            },
            {
                id: 'TextareaField',
                get label() {
                    return t('components.TextareaField.label')
                },
                icon: ZhijianIcons.WorkspaceIcon,
                get detail() {
                    return t('components.TextareaField.detail')
                },
            },
            {
                id: 'FileField',
                get label() {
                    return t('components.FileField.label')
                },
                icon: ZhijianIcons.FolderOpenIcon,
                get detail() {
                    return t('components.FileField.detail')
                },
            },
            controlExamples.Checkbox,
            {
                id: 'ActionRow',
                get label() {
                    return t('components.ActionRow.label')
                },
                icon: ZhijianIcons.SharedProjectsIcon,
                get detail() {
                    return t('components.ActionRow.detail')
                },
            },
        ],
    },
    {
        id: 'content',
        section: 'basics',
        get label() {
            return t(categoryLabels.content)
        },
        icon: ZhijianIcons.LibraryIcon,
        get description() {
            return t('components.category.content')
        },
        items: [
            {
                id: 'PageHeading',
                get label() {
                    return t('components.PageHeading.label')
                },
                icon: ZhijianIcons.SidebarToggleIcon,
                get detail() {
                    return t('components.PageHeading.detail')
                },
            },
            {
                id: 'SectionHeader',
                get label() {
                    return t('components.SectionHeader.label')
                },
                icon: ZhijianIcons.SidebarToggleIcon,
                get detail() {
                    return t('components.SectionHeader.detail')
                },
            },
            {
                id: 'SurfacePanel',
                get label() {
                    return t('components.SurfacePanel.label')
                },
                icon: ZhijianIcons.WorkspaceIcon,
                get detail() {
                    return t('components.SurfacePanel.detail')
                },
            },
            {
                id: 'Disclosure',
                get label() {
                    return t('components.Disclosure.label')
                },
                icon: ZhijianIcons.SidebarToggleIcon,
                get detail() {
                    return t('components.Disclosure.detail')
                },
            },
            {
                id: 'ProfileHeader',
                get label() {
                    return t('components.ProfileHeader.label')
                },
                icon: ZhijianIcons.ReviewIcon,
                get detail() {
                    return t('components.ProfileHeader.detail')
                },
            },
            {
                id: 'ShortcutCard',
                get label() {
                    return t('components.ShortcutCard.label')
                },
                icon: ZhijianIcons.LibraryIcon,
                get detail() {
                    return t('components.ShortcutCard.detail')
                },
            },
            {
                id: 'QueueItem',
                get label() {
                    return t('components.QueueItem.label')
                },
                icon: ZhijianIcons.ReviewIcon,
                get detail() {
                    return t('components.QueueItem.detail')
                },
            },
        ],
    },
    {
        id: 'feedback',
        section: 'basics',
        get label() {
            return t(categoryLabels.feedback)
        },
        icon: ZhijianIcons.StatusIcon,
        get description() {
            return t('components.category.feedback')
        },
        items: [
            {
                id: 'StatusBadge',
                get label() {
                    return t('components.StatusBadge.label')
                },
                icon: ZhijianIcons.StatusIcon,
                get detail() {
                    return t('components.StatusBadge.detail')
                },
            },
            {
                id: 'CountBadge',
                get label() {
                    return t('components.CountBadge.label')
                },
                icon: ZhijianIcons.StatusIcon,
                get detail() {
                    return t('components.CountBadge.detail')
                },
            },
            {
                id: 'IndicatorDot',
                get label() {
                    return t('components.IndicatorDot.label')
                },
                icon: ZhijianIcons.UpdatesIcon,
                get detail() {
                    return t('components.IndicatorDot.detail')
                },
            },
            {
                id: 'MessageHost',
                get label() {
                    return t('components.MessageHost.label')
                },
                icon: ZhijianIcons.StatusIcon,
                get detail() {
                    return t('components.MessageHost.detail')
                },
            },
            {
                id: 'InlineNotice',
                get label() {
                    return t('components.InlineNotice.label')
                },
                icon: ZhijianIcons.StatusIcon,
                get detail() {
                    return t('components.InlineNotice.detail')
                },
            },
            {
                id: 'StatusRow',
                get label() {
                    return t('components.StatusRow.label')
                },
                icon: ZhijianIcons.SharedProjectsIcon,
                get detail() {
                    return t('components.StatusRow.detail')
                },
            },
            {
                id: 'ConfirmDialog',
                get label() {
                    return t('components.ConfirmDialog.label')
                },
                icon: ZhijianIcons.ReviewIcon,
                get detail() {
                    return t('components.ConfirmDialog.detail')
                },
            },
            {
                id: 'Dialog',
                get label() {
                    return t('components.Dialog.label')
                },
                icon: ZhijianIcons.WorkspaceIcon,
                get detail() {
                    return t('components.Dialog.detail')
                },
            },
            {
                id: 'EmptyState',
                get label() {
                    return t('components.EmptyState.label')
                },
                icon: ZhijianIcons.FolderOpenIcon,
                get detail() {
                    return t('components.EmptyState.detail')
                },
            },
            {
                id: 'LoadingState',
                get label() {
                    return t('components.LoadingState.label')
                },
                icon: ZhijianIcons.ActivityIcon,
                get detail() {
                    return t('components.LoadingState.detail')
                },
            },
        ],
    },
    {
        id: 'charts',
        section: 'resources',
        get label() {
            return t(categoryLabels.charts)
        },
        icon: ZhijianIcons.ActivityIcon,
        get description() {
            return t('components.category.charts')
        },
        items: [
            {
                id: 'DotDistributionChart',
                get label() {
                    return t('components.DotDistributionChart.label')
                },
                icon: ZhijianIcons.ActivityIcon,
                get detail() {
                    return t('components.DotDistributionChart.detail')
                },
            },
            {
                id: 'TrendChart',
                get label() {
                    return t('components.TrendChart.label')
                },
                icon: ZhijianIcons.ChartLineIcon,
                get detail() {
                    return t('components.TrendChart.detail')
                },
            },
            {
                id: 'IsometricBarChart',
                get label() {
                    return t('components.IsometricBarChart.label')
                },
                icon: ZhijianIcons.WorkspaceIcon,
                get detail() {
                    return t('components.IsometricBarChart.detail')
                },
            },
            {
                id: 'DataTable',
                get label() {
                    return t('components.DataTable.label')
                },
                icon: ZhijianIcons.DashboardIcon,
                get detail() {
                    return t('components.DataTable.detail')
                },
            },
            {
                id: 'MetricCard',
                get label() {
                    return t('components.MetricCard.label')
                },
                icon: ZhijianIcons.ActivityIcon,
                get detail() {
                    return t('components.MetricCard.detail')
                },
            },
            {
                id: 'MetricBreakdown',
                get label() {
                    return t('components.MetricBreakdown.label')
                },
                icon: ZhijianIcons.DashboardIcon,
                get detail() {
                    return t('components.MetricBreakdown.detail')
                },
            },
            {
                id: 'ProgressIndicator',
                get label() {
                    return t('components.ProgressIndicator.label')
                },
                icon: ZhijianIcons.ActivityIcon,
                get detail() {
                    return t('components.ProgressIndicator.detail')
                },
            },
            {
                id: 'ActivityStrip',
                get label() {
                    return t('components.ActivityStrip.label')
                },
                icon: ZhijianIcons.ActivityIcon,
                get detail() {
                    return t('components.ActivityStrip.detail')
                },
            },
        ],
    },
    {
        id: 'patterns',
        section: 'resources',
        get label() {
            return t(categoryLabels.patterns)
        },
        icon: ZhijianIcons.DashboardIcon,
        get description() {
            return t('components.category.patterns')
        },
        items: [
            {
                id: 'OverviewPattern',
                get label() {
                    return t('components.OverviewPattern.label')
                },
                icon: ZhijianIcons.DashboardIcon,
                get detail() {
                    return t('components.OverviewPattern.detail')
                },
            },
            {
                id: 'IsometricBarPattern',
                get label() {
                    return t('components.IsometricBarPattern.label')
                },
                icon: ZhijianIcons.WorkspaceIcon,
                get detail() {
                    return t('components.IsometricBarPattern.detail')
                },
            },
        ],
    },
    {
        id: 'icons',
        section: 'resources',
        get label() {
            return t(categoryLabels.icons)
        },
        icon: ZhijianIcons.WorkspaceIcon,
        get description() {
            return t('components.category.icons')
        },
        items: [
            {
                id: 'ZhijianIcons',
                get label() {
                    return t('components.ZhijianIcons.label')
                },
                icon: ZhijianIcons.WorkspaceIcon,
                get detail() {
                    return t('components.ZhijianIcons.detail')
                },
            },
        ],
    },
]

export const componentCatalog = componentGroups.flatMap((group) =>
    group.items.map((item) => ({
        id: item.id,
        icon: item.icon,
        get label() {
            return item.label
        },
        get detail() {
            return item.detail
        },
        categoryId: group.id,
    })),
)

export const componentNavigation = computed<readonly NavigationGroup[]>(() =>
    Object.entries(directorySections).map(([section, label]) => ({
        label: t(label),
        items: componentGroups
            .filter((group) => group.section === section)
            .map(({ id, icon }) => ({ id, label: t(categoryLabels[id]), icon })),
    })),
)

export function searchComponents(query: string) {
    const term = query.trim().toLowerCase()
    return componentGroups
        .map(({ id, label, items }) => ({
            label: t(categoryLabels[id]),
            items: items
                .filter((item) => `${item.id} ${item.label} ${label}`.toLowerCase().includes(term))
                .map(({ id, icon }) => ({ id, label: id, icon })),
        }))
        .filter(({ items }) => items.length)
}

export interface ComponentLocation {
    categoryId: string
    exampleId?: string
}

export function useComponentDirectory() {
    const category = ref<string>(componentGroups[0].id)
    const navigationRequest = shallowRef<ComponentLocation>()

    function selectCategory(id: string) {
        category.value = id
        navigationRequest.value = { categoryId: id }
    }

    function selectExample(id: string) {
        const entry = componentCatalog.find((item) => item.id === id)
        if (!entry) return
        category.value = entry.categoryId
        navigationRequest.value = { categoryId: entry.categoryId, exampleId: id }
    }

    function completeNavigation(request: ComponentLocation) {
        if (navigationRequest.value === request) navigationRequest.value = undefined
    }

    return { category, navigationRequest, selectCategory, selectExample, completeNavigation }
}
