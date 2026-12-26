<script setup lang="ts">
import { documentTreeToggleLabel, t } from '../../localization'
import { paginationLabels } from '../../localization/pagination'
import { ArchiveIcon, MoreHorizontalIcon, PencilIcon } from '../../ui/icons'
import { computed, ref, useId, useTemplateRef } from 'vue'
import {
    ActionMenu,
    ActionRow,
    Button,
    CountBadge,
    ContextMenu,
    DocumentTree,
    EmptyState,
    IconButton,
    IconRail,
    LoadingState,
    Dialog,
    MetricBreakdown,
    MetricCard,
    PageHeading,
    Pagination,
    ProfileHeader,
    RailFlyout,
    ZhijianIcons,
    SearchField,
    ShortcutCard,
    SidebarNav,
    SidebarToggle,
    SurfacePanel,
    StatusBadge,
    Switch,
    Tabs,
    vTooltip,
} from '../../ui'
import type {
    ActionMenuItem,
    DocumentNode,
    MetricComparison,
    NavigationGroup,
    NavigationItem,
    ShortcutItem,
    TabItem,
} from '../../ui'
import { sampleDocuments } from './examples'
import { isControlExample } from './catalog'
import type { componentCatalog } from './catalog'
import AppShellExample from './AppShellExample.vue'
import FieldDataExample from './FieldDataExample.vue'
import ControlExample from './ControlExample.vue'
import IconExamples from './IconExamples.vue'
import OverviewPattern from './OverviewPattern.vue'
import IsometricBarPattern from './IsometricBarPattern.vue'
import PatternExample from './PatternExample.vue'

const { entry, anchorId } = defineProps<{ entry: (typeof componentCatalog)[number]; anchorId: string }>()
const id = useId()

const fieldDataExamples = new Set([
    'DateTimeField',
    'TextareaField',
    'FileField',
    'Disclosure',
    'ConfirmDialog',
    'DataTable',
    'ProgressIndicator',
])
const patternExamples = new Set([
    'IconButton',
    'IndicatorDot',
    'SectionHeader',
    'InlineNotice',
    'MessageHost',
    'QueueItem',
    'ActivityStrip',
    'StatusRow',
    'DotDistributionChart',
    'IsometricBarChart',
    'TrendChart',
])
const isPattern = computed(() => entry.categoryId === 'patterns')
const isIconExample = computed(() => entry.categoryId === 'icons')
const title = computed(() => (isPattern.value ? entry.label : `${entry.label} · ${entry.id}`))

const demoItems = computed<readonly NavigationItem[]>(() => [
    { id: 'overview', label: t('components.demo.overview'), icon: ZhijianIcons.HomeIcon, count: 0 },
    { id: 'activity', label: t('components.demo.activity'), icon: ZhijianIcons.ActivityIcon, count: 3 },
    { id: 'archive', label: t('components.demo.archive'), icon: ZhijianIcons.ArchiveIcon },
])
const demoGroups = computed<readonly NavigationGroup[]>(() => [
    { items: demoItems.value.slice(0, 1) },
    { label: t('components.demo.workspace'), items: demoItems.value.slice(1, 2) },
    { label: t('components.demo.history'), items: demoItems.value.slice(2) },
])
const demoActions = computed<readonly ActionMenuItem[]>(() => [
    { id: 'edit', label: t('components.demo.edit'), icon: PencilIcon },
    { id: 'archive', label: t('components.demo.archiveAction'), icon: ArchiveIcon },
])
const demoAction = ref('')
const demoActionName = computed(() => demoActions.value.find((item) => item.id === demoAction.value)?.label)
const demoTabs = computed<readonly TabItem[]>(() => demoItems.value.map(({ id, label }) => ({ id, label })))
const demoSelection = ref('overview')
const demoDetails = ref(false)
const demoName = computed(() => demoItems.value.find((item) => item.id === demoSelection.value)?.label ?? '')
const shortcutItems = computed<readonly ShortcutItem[]>(() => [
    {
        id: 'overview',
        label: t('components.demo.overview'),
        icon: ZhijianIcons.HomeIcon,
        description: t('components.demo.overviewHint'),
    },
    {
        id: 'activity',
        label: t('components.demo.activity'),
        icon: ZhijianIcons.ActivityIcon,
        description: t('components.demo.activityHint'),
    },
    {
        id: 'archive',
        label: t('components.demo.archive'),
        icon: ZhijianIcons.ArchiveIcon,
        description: t('components.demo.archiveHint'),
    },
])
const shortcutSelection = ref('')
const shortcutName = computed(() => shortcutItems.value.find((item) => item.id === shortcutSelection.value)?.label)
const activeTab = ref('overview')
const demoPage = ref(1)
const demoPageCount = 5
const demoServerPage = ref(1)
const demoServerPages = 3
const demoSidebarOpen = ref(true)
const railSettings = ref(false)
const profileMenu = ref(false)
const query = ref('')
const folderQuery = ref('')
const selectedNode = ref('references')
const treeMenu = useTemplateRef('treeMenu')
const editingNode = ref('')
const titles = ref<Record<string, string>>({})
const demoTree = computed(() => {
    function branch(nodes: readonly DocumentNode[]): DocumentNode[] {
        return nodes.map((node) => ({
            ...node,
            label: titles.value[node.id] ?? node.label,
            children: node.children && branch(node.children),
        }))
    }
    return branch(sampleDocuments.value)
})
const expandedNodes = ref<readonly string[]>(['workspace', 'notes'])
const count = ref(3)
const badgeFinishes = computed(
    () =>
        [
            { variant: 'flat', label: t('components.demo.flat') },
            { variant: 'raised', label: t('components.demo.raised') },
        ] as const,
)
const badgeTones = computed(
    () =>
        [
            { tone: 'neutral', text: t('components.demo.notStarted') },
            { tone: 'success', text: t('components.demo.completed') },
            { tone: 'pending', text: t('components.demo.pending') },
            { tone: 'warning', text: t('components.demo.warning') },
            { tone: 'danger', text: t('components.demo.failed') },
        ] as const,
)
const executions = ref<number | ''>(340)
const metricValue = computed(() => Math.max(0, Number(executions.value)))
const metricComparison = computed<MetricComparison>(() => {
    const difference = metricValue.value - 280
    return {
        value: t('components.demo.comparison', { value: `${difference > 0 ? '+' : ''}${difference}` }),
        baseline: t('components.demo.baseline'),
        direction: difference === 0 ? 'flat' : difference > 0 ? 'up' : 'down',
    }
})
const loadingPreview = ref(true)
const actionExpanded = ref(false)
const headingActions = ref(true)
const headingDescription = ref(true)
const demoDialogOpen = ref(false)
const demoViewportDialogOpen = ref(false)
const demoDialogLocked = ref(false)
const emptyFilter = ref(true)
function selectRailDemo(id: string) {
    demoSelection.value = id
    railSettings.value = false
}

function commitTitle(title: string) {
    titles.value[editingNode.value] = title.trim() || titles.value[editingNode.value]
    editingNode.value = ''
}
</script>

<template>
    <article class="gallery-entry" :aria-label="t('components.example', { title })">
        <PageHeading
            :id="anchorId"
            as="h2"
            class="gallery-heading"
            :title="title"
            :description="entry.detail"
            tabindex="-1"
        >
            <template v-if="$slots.actions" #actions><slot name="actions" /></template>
        </PageHeading>
        <SurfacePanel
            v-if="!isPattern"
            as="section"
            class="component-preview"
            variant="glass"
            :aria-label="`${title} · ${t(isIconExample ? 'components.iconPreview' : 'components.preview')}`"
        >
            <h3 v-if="!isIconExample" class="gallery-label preview-label">{{ t('components.preview') }}</h3>
            <div class="demo-content">
                <AppShellExample v-if="entry.id === 'AppShell'" />
                <ControlExample v-else-if="isControlExample(entry.id)" :kind="entry.id" />
                <FieldDataExample v-else-if="fieldDataExamples.has(entry.id)" :kind="entry.id" />
                <PatternExample v-else-if="patternExamples.has(entry.id)" :kind="entry.id" />
                <div v-else-if="entry.id === 'IconRail'" class="rail-example">
                    <IconRail
                        :model-value="railSettings ? '' : demoSelection"
                        :items="demoItems"
                        current-kind="location"
                        :navigation-label="t('components.demo.primaryNav')"
                        show-settings
                        :settings-label="t('components.demo.settings')"
                        :settings-active="railSettings"
                        @select="selectRailDemo"
                        @settings="railSettings = !railSettings"
                    />
                    <p aria-live="polite">{{ railSettings ? t('components.demo.settings') : demoName }}</p>
                </div>
                <div v-else-if="entry.id === 'RailFlyout'" class="compact-example">
                    <RailFlyout
                        :menu="{
                            title: t('components.demo.groupNav'),
                            icon: ZhijianIcons.WorkspaceIcon,
                            closeLabel: t('shell.closeNavigation'),
                            groups: demoGroups,
                            selected: demoSelection,
                        }"
                        @select="demoSelection = $event"
                    >
                        <template #default="{ triggerAttrs, openMenu }">
                            <Button v-bind="triggerAttrs" @click="openMenu">{{
                                t('components.demo.openNavigation')
                            }}</Button>
                        </template>
                    </RailFlyout>
                    <p class="demo-value" aria-live="polite">
                        {{ t('components.demo.selectedNav', { label: demoName }) }}
                    </p>
                </div>
                <div v-else-if="entry.id === 'ActionMenu'" class="compact-example">
                    <ActionMenu
                        :label="t('components.demo.cardActions')"
                        :items="demoActions"
                        @select="demoAction = $event"
                    >
                        <template #default="{ triggerAttrs, openMenu }">
                            <IconButton
                                v-bind="triggerAttrs"
                                :icon="MoreHorizontalIcon"
                                size="sm"
                                :label="t('components.demo.openActions')"
                                @click="openMenu"
                            />
                        </template>
                    </ActionMenu>
                    <p class="demo-value" aria-live="polite">
                        {{
                            demoActionName
                                ? t('components.demo.selectedAction', { label: demoActionName })
                                : t('components.demo.openActionsHint')
                        }}
                    </p>
                </div>
                <div v-else-if="entry.id === 'SidebarNav'" class="compact-example">
                    <SidebarNav
                        v-model="demoSelection"
                        :groups="demoGroups"
                        :label="t('components.demo.groupNav')"
                        :item-expanded="(id) => (id === 'activity' ? demoDetails : undefined)"
                        @select="
                            (id) => {
                                if (id === 'activity') demoDetails = !demoDetails
                            }
                        "
                    >
                        <template #item-actions="{ id }">
                            <IconButton
                                v-if="id === 'activity'"
                                size="sm"
                                :icon="ZhijianIcons.ChevronDownIcon"
                                :label="t('components.demo.activityHint')"
                                :aria-expanded="demoDetails"
                                @click="demoDetails = !demoDetails"
                            />
                        </template>
                        <template #item-children="{ id }">
                            <ul v-if="id === 'activity' && demoDetails" class="demo-nav-children">
                                <li>{{ t('components.demo.activityHint') }}</li>
                            </ul>
                        </template>
                    </SidebarNav>
                    <p class="demo-value" aria-live="polite">
                        {{ t('components.demo.selectedNav', { label: demoName }) }}
                    </p>
                </div>
                <div v-else-if="entry.id === 'SidebarToggle'" class="toggle-example">
                    <SidebarToggle
                        :expanded="demoSidebarOpen"
                        :expand-label="t('components.demo.expandSidebar')"
                        :collapse-label="t('components.demo.collapseSidebar')"
                        @toggle="demoSidebarOpen = !demoSidebarOpen"
                    />
                    <p class="demo-value" role="status">
                        {{
                            demoSidebarOpen
                                ? t('components.demo.sidebarExpanded')
                                : t('components.demo.sidebarCollapsed')
                        }}
                    </p>
                </div>
                <div v-else-if="entry.id === 'ProfileHeader'" class="profile-examples">
                    <div class="example-field">
                        <span>{{ t('components.demo.workspaceSidebar') }}</span>
                        <ProfileHeader
                            :name="t('components.demo.user')"
                            :description="t('components.demo.personalWorkspace')"
                        />
                    </div>
                    <div class="example-field">
                        <span>{{ t('components.demo.compactProfile') }}</span>
                        <ProfileHeader :name="t('components.demo.user')" compact />
                    </div>
                    <div class="example-field">
                        <span>{{ t('components.demo.accountMenu') }}</span>
                        <ProfileHeader
                            :name="t('components.demo.user')"
                            email="demo@example.com"
                            :menu-open="profileMenu"
                            @toggle="profileMenu = !profileMenu"
                            @keydown.esc="profileMenu = false"
                        >
                            <template #menu
                                ><div v-if="profileMenu" class="account-example">demo@example.com</div></template
                            >
                        </ProfileHeader>
                    </div>
                </div>
                <div v-else-if="entry.id === 'SearchField'" class="example-fields">
                    <div class="example-field">
                        <span>{{ t('components.demo.insetSearchExample') }}</span><SearchField
                            v-model="query"
                            :label="t('components.demo.insetSearch')"
                            :placeholder="t('components.demo.searchPlaceholder')"
                            :maxlength="80"
                        />
                    </div>
                    <div class="example-field">
                        <span>{{ t('components.demo.outlineSearchExample') }}</span><SearchField
                            v-model="query"
                            :label="t('components.demo.outlineSearch')"
                            :placeholder="t('components.demo.searchPlaceholder')"
                            variant="outline"
                        />
                    </div>
                    <p class="demo-value" aria-live="polite">
                        {{ t('components.demo.currentValue', { value: query || t('components.demo.blank') }) }}
                    </p>
                </div>
                <div v-else-if="entry.id === 'DocumentTree'" class="compact-example">
                    <SearchField
                        v-model="folderQuery"
                        :label="t('components.demo.filterFolders')"
                        :placeholder="t('components.demo.searchFolders')"
                    />
                    <DocumentTree
                        v-model="selectedNode"
                        v-model:expanded="expandedNodes"
                        explorer
                        :nodes="demoTree"
                        :editing-id="editingNode"
                        :edit-label="t('components.demo.edit')"
                        :confirm-label="t('common.confirm')"
                        :context-id="treeMenu?.openedId"
                        @rename="editingNode = $event.id"
                        @context="(node, event) => treeMenu?.show(event, node.id, demoActions.slice(0, 1))"
                        @commit="commitTitle"
                        @cancel="editingNode = ''"
                        :query="folderQuery"
                        :label="t('components.demo.documentTree')"
                        :empty-text="t('components.demo.emptyDirectory')"
                        :no-matches-text="t('components.demo.noMatchingFiles')"
                        :toggle-label="documentTreeToggleLabel"
                    />
                    <ContextMenu ref="treeMenu" @choose="editingNode = $event" />
                </div>
                <div v-else-if="entry.id === 'Tabs'" class="example-fields">
                    <Tabs v-model="activeTab" :items="demoTabs" :label="t('components.demo.tabs')" v-slot="{ active }">
                        <p :key="active.id" class="zj-enter">
                            {{ t('components.demo.tabPanel', { label: active.label }) }}
                        </p>
                    </Tabs>
                </div>
                <div v-else-if="entry.id === 'Pagination'" class="finish-list">
                    <div class="example-field">
                        <span class="finish-label">{{ t('components.demo.knownPageSize') }}</span>
                        <Pagination
                            v-model="demoPage"
                            :label="t('components.demo.knownPagination')"
                            :page-count="demoPageCount"
                            v-bind="paginationLabels"
                        />
                    </div>
                    <div class="example-field">
                        <span class="finish-label">{{ t('components.demo.serverPageSize') }}</span>
                        <Pagination
                            v-model="demoServerPage"
                            size="sm"
                            :label="t('components.demo.serverPagination')"
                            :has-next-page="demoServerPage < demoServerPages"
                            v-bind="paginationLabels"
                        />
                    </div>
                </div>
                <MetricBreakdown
                    v-else-if="entry.id === 'MetricBreakdown'"
                    class="compact-example"
                    :label="t('components.demo.businessMetrics')"
                    :items="[
                        { id: 'income', label: t('components.demo.income'), value: t('components.demo.sampleIncome') },
                        { id: 'net', label: t('components.demo.net'), value: t('components.demo.sampleNet') },
                        { id: 'time', label: t('components.demo.onlineTime'), value: t('components.demo.sampleTime') },
                    ]"
                />
                <div v-else-if="entry.id === 'MetricCard'" class="compact-example">
                    <MetricCard
                        :label="t('components.demo.runs')"
                        :value="metricValue"
                        :unit="t('components.demo.runUnit')"
                        :comparison="metricComparison"
                    />
                    <label class="demo-control"
                        >{{ t('components.demo.metricInput') }}<input v-model.number="executions" type="number" min="0"
                    /></label>
                </div>
                <div v-else-if="entry.id === 'CountBadge'" class="badge-example">
                    <div class="badge-samples">
                        <CountBadge :count="0" /><CountBadge :count="count" /><CountBadge :count="128" />
                    </div>
                    <label class="demo-control"
                        >{{ t('components.demo.badgeInput')
                        }}<input
                            v-model.number="count"
                            class="zj-field-control count-input"
                            type="number"
                            inputmode="numeric"
                            min="0"
                    /></label>
                </div>
                <div v-else-if="entry.id === 'PageHeading'" class="page-example">
                    <PageHeading
                        as="h2"
                        :title="t('components.demo.projectOverview')"
                        :description="headingDescription ? t('components.demo.projectHint') : undefined"
                    >
                        <template v-if="headingActions" #actions>
                            <Button @click="headingDescription = !headingDescription">
                                {{
                                    t(
                                        headingDescription
                                            ? 'components.demo.hideDescription'
                                            : 'components.demo.showDescription',
                                    )
                                }}
                            </Button>
                        </template>
                    </PageHeading>
                    <SurfacePanel variant="raised">
                        <Switch
                            v-model="headingActions"
                            :label="t('components.demo.showHeadingActions')"
                            :description="t('components.demo.headingSpacing')"
                        />
                    </SurfacePanel>
                </div>
                <div v-else-if="entry.id === 'Dialog'">
                    <div class="example-fields">
                        <Button variant="primary" @click="demoDialogOpen = true">{{
                            t('components.demo.openDialog')
                        }}</Button>
                        <Button @click="demoViewportDialogOpen = true">{{ t('components.demo.openViewport') }}</Button>
                    </div>
                    <Dialog
                        v-model:open="demoViewportDialogOpen"
                        :title="t('components.demo.viewportDialog')"
                        :close-label="t('components.demo.closeReading')"
                        size="viewport"
                        chrome="floating-close"
                    >
                        <p>{{ t('components.demo.viewportHint') }}</p>
                    </Dialog>
                    <Dialog
                        v-model:open="demoDialogOpen"
                        :title="t('components.demo.edit')"
                        :description="t('components.demo.dialogHint')"
                        :close-label="t('common.closeDialog')"
                        :dismissible="!demoDialogLocked"
                    >
                        <Switch v-model="demoDialogLocked" :label="t('components.demo.preventClose')" />
                        <template #footer>
                            <Button v-tooltip="t('components.demo.closeDialogHint')" @click="demoDialogOpen = false">{{
                                t('components.demo.done')
                            }}</Button>
                        </template>
                    </Dialog>
                </div>
                <div v-else-if="entry.id === 'SurfacePanel'" class="panel-examples">
                    <SurfacePanel corners="all">{{ t('components.demo.raisedPanel') }}</SurfacePanel>
                    <SurfacePanel variant="glass">{{ t('components.demo.glassPanel') }}</SurfacePanel>
                    <SurfacePanel variant="quiet">{{ t('components.demo.quietPanel') }}</SurfacePanel>
                    <SurfacePanel variant="raised">{{ t('components.demo.todayPanel') }}</SurfacePanel>
                </div>
                <div v-else-if="entry.id === 'ShortcutCard'" class="shortcut-example">
                    <ShortcutCard :items="shortcutItems" @select="shortcutSelection = $event" />
                    <p class="demo-value" role="status">
                        {{
                            shortcutName
                                ? t('components.demo.triggered', { label: shortcutName })
                                : t('components.demo.shortcutHint')
                        }}
                    </p>
                </div>
                <div v-else-if="entry.id === 'ActionRow'" class="compact-example">
                    <ActionRow
                        :label="actionExpanded ? t('components.demo.hideReport') : t('components.demo.showReport')"
                        :aria-expanded="actionExpanded"
                        :aria-controls="`${id}-report`"
                        @click="actionExpanded = !actionExpanded"
                    />
                    <Transition name="zj-reveal">
                        <div v-show="actionExpanded" :id="`${id}-report`" class="zj-reveal" :inert="!actionExpanded">
                            <div class="zj-reveal-inner">
                                <SurfacePanel variant="quiet">{{ t('components.demo.report') }}</SurfacePanel>
                            </div>
                        </div>
                    </Transition>
                </div>
                <div v-else-if="entry.id === 'EmptyState'" class="state-demo">
                    <div v-if="emptyFilter" class="state-pair">
                        <!-- 整页没有内容时用 variant="page"：大图标、主操作。 -->
                        <SurfacePanel variant="raised">
                            <EmptyState
                                class="zj-enter"
                                variant="page"
                                :icon="ZhijianIcons.FolderOpenIcon"
                                :title="t('components.demo.noFiles')"
                                :description="t('components.demo.clearFilterHint')"
                            >
                                <template #actions
                                    ><Button size="sm" variant="primary" @click="emptyFilter = false">{{
                                        t('components.demo.clearFilter')
                                    }}</Button></template
                                >
                            </EmptyState>
                        </SurfacePanel>
                        <!-- 卡片和列表内部用默认的紧凑样式，图标通过 icon 属性或插槽传入。 -->
                        <EmptyState
                            class="zj-enter"
                            :title="t('components.demo.noFiles')"
                            :description="t('components.demo.clearFilterHint')"
                        >
                            <template #actions
                                ><Button size="sm" @click="emptyFilter = false">{{
                                    t('components.demo.clearFilter')
                                }}</Button></template
                            >
                        </EmptyState>
                    </div>
                    <div v-else class="state-result zj-enter">
                        <p role="status">{{ t('components.demo.filesFound') }}</p>
                        <Button size="sm" @click="emptyFilter = true">{{ t('components.demo.applyFilter') }}</Button>
                    </div>
                </div>
                <div v-else-if="entry.id === 'StatusBadge'" class="finish-list">
                    <div
                        v-for="finish in badgeFinishes"
                        :key="finish.variant"
                        class="status-examples"
                        role="group"
                        :aria-label="finish.label"
                    >
                        <span class="finish-label">{{ finish.label }}</span>
                        <StatusBadge
                            v-for="badge in badgeTones"
                            :key="badge.tone"
                            :variant="finish.variant"
                            :tone="badge.tone"
                            dot
                            >{{ badge.text }}</StatusBadge
                        >
                    </div>
                </div>
                <div v-else-if="entry.id === 'LoadingState'" class="compact-example">
                    <div class="loading-demo-content">
                        <LoadingState v-if="loadingPreview" :label="t('components.demo.loadingWorkflows')" :rows="4" />
                        <SurfacePanel v-else class="zj-enter" variant="quiet" role="status">{{
                            t('components.demo.workflowsLoaded')
                        }}</SurfacePanel>
                    </div>
                    <Button size="sm" class="demo-load" @click="loadingPreview = !loadingPreview">
                        {{ loadingPreview ? t('components.demo.finishLoading') : t('components.demo.reload') }}
                    </Button>
                </div>
                <IconExamples v-else-if="isIconExample" />
            </div>
        </SurfacePanel>
        <OverviewPattern v-else-if="entry.id === 'OverviewPattern'" />
        <IsometricBarPattern v-else />
        <section v-if="!isPattern" class="component-import" :aria-labelledby="`${id}-import`">
            <h3 :id="`${id}-import`" class="gallery-label">{{ t('components.usage') }}</h3>
            <pre v-if="entry.id === 'MessageHost'"><code>import { MessageHost, createMessageQueue } from 'zhijian-ui'
import 'zhijian-ui/style.css'

const message = createMessageQueue()
// {{ t('components.demo.mountInTemplate') }} &lt;MessageHost :queue="message" /&gt;
message.success('{{ t('components.demo.exampleSaved') }}')
message.show('{{ t('components.demo.exampleDeleted') }}', { tone: 'success', action: { label: '{{ t('components.demo.undo') }}', onClick: () =&gt; message.success('{{ t('components.demo.exampleRestored') }}') } })

// {{ t('components.demo.mountInTemplate') }} &lt;MessageHost :queue="reminders" placement="top-end" /&gt;
const reminders = createMessageQueue()
reminders.show('{{ t('components.pattern.alarmMessage') }}', { duration: 30_000 })</code></pre>
            <pre v-else-if="entry.id === 'PageHeading'"><code>import { PageHeading, SurfacePanel } from 'zhijian-ui'
import 'zhijian-ui/style.css'

&lt;div class="page"&gt;
  &lt;PageHeading :title="title" :description="description" /&gt;
  &lt;SurfacePanel variant="raised"&gt;…&lt;/SurfacePanel&gt;
&lt;/div&gt;

.page { display: grid; gap: var(--zj-page-gap); }</code></pre>
            <pre
                v-else-if="entry.id === 'IconRail' || entry.id === 'SidebarNav'"
            ><code>import { {{ entry.id }} } from 'zhijian-ui'
import 'zhijian-ui/style.css'

&lt;{{ entry.id }} v-model="selected" :{{ entry.id === 'IconRail' ? 'items="items"' : 'groups="groups"' }} @prepare="preload" @select="navigate" /&gt;</code></pre>
            <pre v-else-if="isIconExample"><code>import { IconButton, ZhijianIcons } from 'zhijian-ui'
import 'zhijian-ui/style.css'

// {{ t('components.demo.useInTemplate') }} &lt;IconButton :icon="ZhijianIcons.SearchIcon" label="{{ t('common.search') }}" /&gt;</code></pre>
            <pre v-else><code>import { {{ entry.id }} } from 'zhijian-ui'
import 'zhijian-ui/style.css'</code></pre>
        </section>
    </article>
</template>

<style scoped>
.demo-content {
    display: contents;
}
.gallery-entry {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
}
.gallery-heading {
    scroll-margin-block-start: 12px;
}
.gallery-heading:focus-visible {
    outline: 2px solid var(--zj-focus);
    outline-offset: 4px;
    border-radius: 4px;
}
.gallery-heading :deep(.heading-description) {
    display: block;
    margin: 6px 0 0;
}
.gallery-label {
    margin: 0;
    color: var(--zj-ui-muted);
    font-size: var(--zj-text-caption, 12px);
    line-height: 1.4;
}
.component-preview {
    --zj-panel-padding: clamp(16px, 2vw, 24px);
    --zj-panel-radius: 14px;
    min-height: 166px;
}
.preview-label {
    padding-block-end: 12px;
    margin-block-end: 16px;
    border-block-end: 1px solid var(--zj-border);
}
.page-example {
    display: grid;
    gap: var(--zj-page-gap);
}
.finish-list {
    display: grid;
    gap: 12px;
}
.finish-label {
    font-size: var(--zj-text-caption, 12px);
    color: var(--zj-ui-muted);
}
.status-examples {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
}
.panel-examples {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 120px), 1fr));
    gap: 12px;
}
.state-demo {
    display: grid;
    place-items: center;
    min-height: 116px;
}
.state-pair {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: center;
    gap: 16px;
    inline-size: 100%;
}
.state-result {
    text-align: center;
}
.state-result p {
    margin: 0 0 12px;
    font-size: var(--zj-text-caption, 12px);
}
.demo-load {
    justify-self: start;
}
.loading-demo-content {
    min-height: 88px;
}
.demo-control .count-input {
    inline-size: 100px;
    appearance: textfield;
    font-variant-numeric: tabular-nums;
}
.count-input::-webkit-inner-spin-button,
.count-input::-webkit-outer-spin-button {
    appearance: none;
    margin: 0;
}
.demo-control {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    color: var(--zj-heading-muted);
    font-size: var(--zj-text-control, 13px);
}
.demo-control input[type='number']:not(.count-input) {
    width: 100px;
    padding: 5px 8px;
    border: 1px solid var(--zj-border);
    border-radius: 6px;
    background: var(--zj-search-quiet);
}
.toggle-example {
    display: flex;
    align-items: center;
    gap: 8px;
}
.profile-examples {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 152px), 1fr));
    gap: 14px;
}
.rail-example {
    display: grid;
    grid-template-columns: 58px 1fr;
    align-items: start;
    gap: 18px;
    min-height: 178px;
}
.rail-example .rail {
    height: 100%;
}
.rail-example p,
.demo-value {
    margin: 0;
    color: var(--zj-heading-muted);
}
.demo-nav-children {
    margin: 0 0 8px;
    padding-inline-start: 2em;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption, 12px);
}
.shortcut-example {
    display: grid;
    gap: 12px;
}
.compact-example {
    display: grid;
    gap: 12px;
    width: min(100%, 420px);
}
.account-example {
    width: max-content;
    max-width: 100%;
    margin-top: 8px;
    padding: 7px 9px;
    border: 1px solid var(--zj-border);
    border-radius: 6px;
    background: var(--zj-search-quiet);
    overflow-wrap: anywhere;
}
.example-fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 190px), 1fr));
    gap: 14px;
}
.example-field {
    display: grid;
    gap: 6px;
    color: var(--zj-heading-muted);
}
.example-fields .demo-value {
    grid-column: 1 / -1;
}
.badge-example {
    display: grid;
    gap: 15px;
}
.badge-samples {
    display: flex;
    align-items: center;
    gap: 12px;
}
.badge-samples > * {
    min-width: 24px;
    height: 24px;
    padding-inline: 6px;
    font-size: var(--zj-text-caption, 12px);
}
.component-import {
    display: grid;
    gap: 8px;
    min-inline-size: 0;
}
.component-import pre {
    margin: 0;
    padding: 12px 16px;
    border: 1px solid var(--zj-border);
    border-radius: 10px;
    background: var(--zj-search-focus);
    color: var(--zj-ink);
    font-size: var(--zj-text-caption, 12px);
    overflow-x: auto;
}
</style>
