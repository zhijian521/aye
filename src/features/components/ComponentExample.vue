<script setup lang="ts">
import { Archive, Pencil, SquareMenu } from '@lucide/vue'
import { computed, ref, useId } from 'vue'
import {
  ActionMenu, ActionRow, Button, CountBadge, DocumentTree, EmptyState, IconButton, IconRail, LoadingState,
  Dialog, MetricBreakdown, MetricCard, PageHeading, Pagination, ProfileHeader, RailFlyout, ZhijianIcons, SearchField, ShortcutCard, SidebarNav, SidebarToggle, SurfacePanel, StatusBadge, Switch, Tabs, vTooltip,
} from '../../ui'
import type { ActionMenuItem, MetricComparison, NavigationGroup, NavigationItem, ShortcutItem, TabItem } from '../../ui'
import { sampleDocuments } from './examples'
import { isControlExample } from './catalog'
import type { componentCatalog } from './catalog'
import AppShellExample from './AppShellExample.vue'
import FieldDataExample from './FieldDataExample.vue'
import ControlExample from './ControlExample.vue'
import OverviewPattern from './OverviewPattern.vue'
import IsometricBarPattern from './IsometricBarPattern.vue'
import PatternExample from './PatternExample.vue'

const { entry, anchorId } = defineProps<{ entry: (typeof componentCatalog)[number]; anchorId: string }>()
const id = useId()

const fieldDataExamples = new Set(['DateTimeField', 'TextareaField', 'FileField', 'Disclosure', 'ConfirmDialog', 'DataTable', 'ProgressIndicator'])
const patternExamples = new Set([
  'IconButton', 'IndicatorDot', 'SectionHeader', 'InlineNotice', 'MessageHost', 'QueueItem', 'ActivityStrip', 'StatusRow',
  'DotDistributionChart', 'IsometricBarChart',
])
const isPattern = computed(() => entry.categoryId === 'patterns')
const title = computed(() => isPattern.value ? entry.label : `${entry.label} · ${entry.id}`)

const demoItems: readonly NavigationItem[] = [
  { id: 'overview', label: '概览', icon: ZhijianIcons.HomeIcon, count: 0 },
  { id: 'activity', label: '动态', icon: ZhijianIcons.ActivityIcon, count: 3 },
  { id: 'archive', label: '归档', icon: ZhijianIcons.ArchiveIcon },
]
const demoGroups: readonly NavigationGroup[] = [
  { items: demoItems.slice(0, 1) },
  { label: '工作区', items: demoItems.slice(1, 2) },
  { label: '历史记录', items: demoItems.slice(2) },
]
const demoActions: readonly ActionMenuItem[] = [
  { id: 'edit', label: '编辑示例', icon: Pencil },
  { id: 'archive', label: '归档示例', icon: Archive },
]
const demoAction = ref('')
const demoTabs: readonly TabItem[] = demoItems.map(({ id, label }) => ({ id, label }))
const demoSelection = ref('overview')
const demoName = computed(() => demoItems.find((item) => item.id === demoSelection.value)?.label ?? '')
const shortcutItems: readonly ShortcutItem[] = [
  { id: 'overview', label: '概览', icon: ZhijianIcons.HomeIcon, description: '查看工作区常用信息。' },
  { id: 'activity', label: '动态', icon: ZhijianIcons.ActivityIcon, description: '查看最近的变更与活动。' },
  { id: 'archive', label: '归档', icon: ZhijianIcons.ArchiveIcon, description: '浏览已归档的内容。' },
]
const shortcutSelection = ref('')
const shortcutName = computed(() => shortcutItems.find((item) => item.id === shortcutSelection.value)?.label)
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
const expandedNodes = ref<readonly string[]>(['workspace', 'notes'])
const count = ref(3)
const badgeFinishes = [{ variant: 'flat', label: '平面' }, { variant: 'raised', label: '立体' }] as const
const badgeTones = [{ tone: 'neutral', text: '未开始' }, { tone: 'success', text: '已完成' }, { tone: 'pending', text: '待确认' }, { tone: 'warning', text: '需要留意' }, { tone: 'danger', text: '同步失败' }] as const
const executions = ref<number | ''>(340)
const metricValue = computed(() => Math.max(0, Number(executions.value)))
const metricComparison = computed<MetricComparison>(() => {
  const difference = metricValue.value - 280
  return {
    value: `${difference > 0 ? '+' : ''}${difference} 次`,
    baseline: '较上周期的 280 次',
    direction: difference === 0 ? 'flat' : difference > 0 ? 'up' : 'down',
  }
})
const loadingPreview = ref(true)
const actionExpanded = ref(false)
const demoDialogOpen = ref(false)
const demoViewportDialogOpen = ref(false)
const demoDialogLocked = ref(false)
const emptyFilter = ref(true)
function selectRailDemo(id: string) {
  demoSelection.value = id
  railSettings.value = false
}

</script>

<template>
  <article class="gallery-entry" :aria-label="`${title} 示例`">
    <PageHeading :id="anchorId" as="h2" class="gallery-heading" :title="title" :description="entry.detail" tabindex="-1">
      <template v-if="$slots.actions" #actions><slot name="actions" /></template>
    </PageHeading>
    <SurfacePanel v-if="!isPattern" as="section" class="component-preview" variant="glass" :aria-label="`${title} · 交互预览`">
      <h3 class="gallery-label preview-label">交互预览</h3>
      <AppShellExample v-if="entry.id === 'AppShell'" />
      <ControlExample v-else-if="isControlExample(entry.id)" :kind="entry.id" />
      <FieldDataExample v-else-if="fieldDataExamples.has(entry.id)" :kind="entry.id" />
      <PatternExample v-else-if="patternExamples.has(entry.id)" :kind="entry.id" />
      <div v-else-if="entry.id === 'IconRail'" class="rail-example">
        <IconRail :model-value="railSettings ? '' : demoSelection" :items="demoItems"
          current-kind="location" navigation-label="演示一级导航" show-settings settings-label="设置" :settings-active="railSettings" @select="selectRailDemo" @settings="railSettings = !railSettings" />
        <p aria-live="polite">{{ railSettings ? '设置' : demoName }}</p>
      </div>
      <div v-else-if="entry.id === 'RailFlyout'" class="compact-example">
        <RailFlyout :menu="{ title: '示例分组导航', groups: demoGroups, selected: demoSelection }" @select="demoSelection = $event">
          <template #default="{ triggerAttrs, openMenu }">
            <Button v-bind="triggerAttrs" @click="openMenu">示例导航</Button>
          </template>
        </RailFlyout>
        <p class="demo-value" aria-live="polite">当前菜单 {{ demoName }}</p>
      </div>
      <div v-else-if="entry.id === 'ActionMenu'" class="compact-example">
        <ActionMenu label="示例卡片操作" :items="demoActions" @select="demoAction = demoActions.find(item => item.id === $event)?.label ?? ''">
          <template #default="{ triggerAttrs, openMenu }">
            <IconButton v-bind="triggerAttrs" :icon="SquareMenu" size="sm" label="打开示例操作" @click="openMenu" />
          </template>
        </ActionMenu>
        <p class="demo-value" aria-live="polite">{{ demoAction ? `已选择：${demoAction}` : '打开菜单查看操作' }}</p>
      </div>
      <div v-else-if="entry.id === 'SidebarNav'" class="compact-example">
        <SidebarNav v-model="demoSelection" :groups="demoGroups" />
        <p class="demo-value" aria-live="polite">当前菜单 {{ demoName }}</p>
      </div>
      <div v-else-if="entry.id === 'SidebarToggle'" class="toggle-example">
        <SidebarToggle :expanded="demoSidebarOpen" expand-label="展开示例侧栏" collapse-label="收起示例侧栏"
          @toggle="demoSidebarOpen = !demoSidebarOpen" />
        <p class="demo-value" role="status">{{ demoSidebarOpen ? '侧栏已展开' : '侧栏已收起' }}</p>
      </div>
      <div v-else-if="entry.id === 'ProfileHeader'" class="profile-examples">
        <div class="example-field">
          <span>工作台侧栏</span>
          <ProfileHeader name="示例用户" description="个人工作台" />
        </div>
        <div class="example-field">
          <span>收起后的紧凑资料</span>
          <ProfileHeader name="示例用户" compact />
        </div>
        <div class="example-field">
          <span>可选账号菜单</span>
          <ProfileHeader name="示例用户" email="demo@example.com" :menu-open="profileMenu"
            @toggle="profileMenu = !profileMenu" @keydown.esc="profileMenu = false">
            <template #menu><div v-if="profileMenu" class="account-example">demo@example.com</div></template>
          </ProfileHeader>
        </div>
      </div>
      <div v-else-if="entry.id === 'SearchField'" class="example-fields">
        <div class="example-field"><span>工作台 · 内凹搜索</span><SearchField v-model="query" label="内凹搜索" placeholder="输入关键词" :maxlength="80" /></div>
        <div class="example-field"><span>可选 · 描边搜索</span><SearchField v-model="query" label="描边搜索" placeholder="输入关键词" variant="outline" /></div>
        <p class="demo-value" aria-live="polite">当前值 {{ query || '空' }}</p>
      </div>
      <div v-else-if="entry.id === 'DocumentTree'" class="compact-example">
        <SearchField v-model="folderQuery" label="筛选演示文件夹" placeholder="搜索文件夹" />
        <DocumentTree v-model="selectedNode" v-model:expanded="expandedNodes" :nodes="sampleDocuments" :query="folderQuery"
          label="个人资料文件树" empty-text="目录为空" no-matches-text="没有匹配的文件夹或文档" />
      </div>
      <Tabs v-else-if="entry.id === 'Tabs'" v-model="activeTab" :items="demoTabs" label="演示标签页" v-slot="{ active }">
        <p :key="active.id" class="zj-enter">{{ active.label }}面板</p>
      </Tabs>
      <div v-else-if="entry.id === 'Pagination'" class="finish-list">
        <div class="example-field">
          <span class="finish-label">默认尺寸 · 已知总页数</span>
          <Pagination v-model="demoPage" label="演示完整分页" :page-count="demoPageCount" />
        </div>
        <div class="example-field">
          <span class="finish-label">小尺寸 · 服务端分页</span>
          <Pagination v-model="demoServerPage" size="sm" label="演示服务端分页" :has-next-page="demoServerPage < demoServerPages" />
        </div>
      </div>
      <MetricBreakdown v-else-if="entry.id === 'MetricBreakdown'" class="compact-example" label="经营指标明细"
        :items="[{ id: 'income', label: '已记录收入', value: '2,400 币' }, { id: 'net', label: '净收益', value: '−120 币' }, { id: 'time', label: '在线时长', value: '48 分' }]" />
      <div v-else-if="entry.id === 'MetricCard'" class="compact-example">
        <MetricCard label="运行次数" :value="metricValue" unit="次" :comparison="metricComparison" />
        <label class="demo-control">指标数值<input v-model.number="executions" type="number" min="0" /></label>
      </div>
      <div v-else-if="entry.id === 'CountBadge'" class="badge-example">
        <div class="badge-samples"><CountBadge :count="0" /><CountBadge :count="count" /><CountBadge :count="128" /></div>
        <label class="demo-control">徽标数值<input v-model.number="count" class="zj-field-control count-input" type="number" inputmode="numeric" min="0" /></label>
      </div>
      <PageHeading v-else-if="entry.id === 'PageHeading'" as="h2" title="项目概览">
        <template #description>查看工作区动态与执行情况。</template>
      </PageHeading>
      <div v-else-if="entry.id === 'Dialog'">
        <div class="example-fields">
          <Button variant="primary" @click="demoDialogOpen = true">打开示例弹窗</Button>
          <Button @click="demoViewportDialogOpen = true">打开近全窗弹窗</Button>
        </div>
        <Dialog v-model:open="demoViewportDialogOpen" title="近全窗弹窗" size="viewport" chrome="floating-close">
          <p>正文从弹窗顶部开始，右上角悬浮关闭，不占用标题栏空间。</p>
        </Dialog>
        <Dialog v-model:open="demoDialogOpen" title="编辑示例" description="按 Esc 关闭，或者开启保护后试一下。" :dismissible="!demoDialogLocked">
          <Switch v-model="demoDialogLocked" label="阻止意外关闭" />
          <template #footer>
            <Button v-tooltip="'关闭弹窗并返回组件预览，不保存任何数据。'" @click="demoDialogOpen = false">完成</Button>
          </template>
        </Dialog>
      </div>
      <div v-else-if="entry.id === 'SurfacePanel'" class="panel-examples">
        <SurfacePanel corners="all">浮起面板</SurfacePanel>
        <SurfacePanel variant="glass">反光面板</SurfacePanel>
        <SurfacePanel variant="quiet">浅底面板</SurfacePanel>
        <SurfacePanel variant="raised">今天要做</SurfacePanel>
      </div>
      <div v-else-if="entry.id === 'ShortcutCard'" class="shortcut-example">
        <ShortcutCard :items="shortcutItems" @select="shortcutSelection = $event" />
        <p class="demo-value" role="status">{{ shortcutName ? `已触发：${shortcutName}` : '点击任一入口试用。' }}</p>
      </div>
      <div v-else-if="entry.id === 'ActionRow'" class="compact-example">
        <ActionRow :label="actionExpanded ? '收起报告' : '查看报告'" :aria-expanded="actionExpanded"
          :aria-controls="`${id}-report`" @click="actionExpanded = !actionExpanded" />
        <Transition name="zj-reveal">
          <div v-show="actionExpanded" :id="`${id}-report`" class="zj-reveal" :inert="!actionExpanded">
            <div class="zj-reveal-inner"><SurfacePanel variant="quiet">本期共有 340 次工作流执行。</SurfacePanel></div>
          </div>
        </Transition>
      </div>
      <div v-else-if="entry.id === 'EmptyState'" class="state-demo">
        <EmptyState v-if="emptyFilter" class="zj-enter" title="没有匹配的文件" description="清除筛选可以查看现有文件。">
          <template #icon><ZhijianIcons.FolderOpenIcon class="zj-icon" aria-hidden="true" /></template>
          <template #actions><Button size="sm" @click="emptyFilter = false">清除筛选</Button></template>
        </EmptyState>
        <div v-else class="state-result zj-enter">
          <p role="status">已找到 5 个文件。</p>
          <Button size="sm" @click="emptyFilter = true">应用筛选</Button>
        </div>
      </div>
      <div v-else-if="entry.id === 'StatusBadge'" class="finish-list">
        <div v-for="finish in badgeFinishes" :key="finish.variant" class="status-examples" role="group" :aria-label="finish.label">
          <span class="finish-label">{{ finish.label }}</span>
          <StatusBadge v-for="badge in badgeTones" :key="badge.tone" :variant="finish.variant" :tone="badge.tone" dot>{{ badge.text }}</StatusBadge>
        </div>
      </div>
      <div v-else-if="entry.id === 'LoadingState'" class="compact-example">
        <div class="loading-demo-content">
          <LoadingState v-if="loadingPreview" label="正在加载工作流" :rows="4" />
          <SurfacePanel v-else class="zj-enter" variant="quiet" role="status">已加载 3 条工作流。</SurfacePanel>
        </div>
        <Button size="sm" class="demo-load" @click="loadingPreview = !loadingPreview">
          {{ loadingPreview ? '完成加载' : '重新加载' }}
        </Button>
      </div>
      <ul v-else class="icon-grid" aria-label="可复用图标">
        <li v-for="(icon, name) in ZhijianIcons" :key="name">
          <component :is="icon" class="zj-icon" />
          <span>{{ name }}</span>
        </li>
      </ul>
    </SurfacePanel>
    <OverviewPattern v-else-if="entry.id === 'OverviewPattern'" />
    <IsometricBarPattern v-else />
    <section v-if="!isPattern" class="component-import" :aria-labelledby="`${id}-import`">
      <h3 :id="`${id}-import`" class="gallery-label">项目中使用</h3>
      <pre v-if="entry.id === 'MessageHost'"><code>import { MessageHost, createMessageQueue } from 'zhijian-ui'
import 'zhijian-ui/style.css'

const message = createMessageQueue()
// 在模板中挂载 &lt;MessageHost :queue="message" /&gt;
message.success('已保存')
message.show('已删除', { tone: 'success', action: { label: '撤销', onClick: () =&gt; message.success('已恢复') } })</code></pre>
      <pre v-else><code>import { {{ entry.id }} } from 'zhijian-ui'
import 'zhijian-ui/style.css'</code></pre>
    </section>
  </article>
</template>

<style scoped>
.gallery-entry { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
.gallery-heading { scroll-margin-block-start: 12px; }
.gallery-heading:focus-visible { outline: 2px solid var(--zj-focus); outline-offset: 4px; border-radius: 4px; }
.gallery-heading :deep(.heading-description) { display: block; margin: 6px 0 0; }
.gallery-label { margin: 0; color: #424d47; font-size: 12px; line-height: 1.4; }
.component-preview { --zj-panel-padding: clamp(16px, 2vw, 24px); --zj-panel-radius: 14px; min-height: 166px; }
.preview-label { padding-block-end: 12px; margin-block-end: 16px; border-block-end: 1px solid var(--zj-border); }
.finish-list { display: grid; gap: 12px; }
.finish-label { font-size: 12px; color: var(--zj-ui-muted); }
.status-examples { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.panel-examples { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 120px), 1fr)); gap: 12px; }
.state-demo { display: grid; place-items: center; min-height: 116px; }
.state-result { text-align: center; }
.state-result p { margin: 0 0 12px; font-size: 12px; }
.demo-load { justify-self: start; }
.loading-demo-content { min-height: 88px; }
.demo-control .count-input { inline-size: 100px; appearance: textfield; font-variant-numeric: tabular-nums; }
.count-input::-webkit-inner-spin-button, .count-input::-webkit-outer-spin-button { appearance: none; margin: 0; }
.demo-control { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; color: #343737; font-size: 13px; }
.demo-control input[type='number']:not(.count-input) { width: 100px; padding: 5px 8px; border: 1px solid var(--zj-border); border-radius: 6px; background: #ffffff40; }
.toggle-example { display: flex; align-items: center; gap: 8px; }
.profile-examples { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 152px), 1fr)); gap: 14px; }
.rail-example { display: grid; grid-template-columns: 58px 1fr; align-items: start; gap: 18px; min-height: 178px; }
.rail-example .rail { height: 100%; }
.rail-example p, .demo-value { margin: 0; color: #343737; }
.shortcut-example { display: grid; gap: 12px; }
.compact-example { display: grid; gap: 12px; width: min(100%, 420px); }
.account-example { width: max-content; max-width: 100%; margin-top: 8px; padding: 7px 9px; border: 1px solid var(--zj-border); border-radius: 6px; background: #ffffff39; overflow-wrap: anywhere; }
.example-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 190px), 1fr)); gap: 14px; }
.example-field { display: grid; gap: 6px; color: #343737; }
.example-fields .demo-value { grid-column: 1 / -1; }
.badge-example { display: grid; gap: 15px; }
.badge-samples { display: flex; align-items: center; gap: 12px; }
.badge-samples > * { min-width: 24px; height: 24px; padding-inline: 6px; font-size: 12px; }
.icon-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 106px), 1fr)); gap: 8px; margin: 0; padding: 0; list-style: none; }
.icon-grid li { display: grid; justify-items: center; align-content: center; gap: 7px; min-height: 68px; padding: 7px 3px; border: 1px solid var(--zj-border); border-radius: 7px; text-align: center; }
.icon-grid .zj-icon { width: 23px; height: 23px; }
.icon-grid span { font-size: 10px; overflow-wrap: anywhere; }
.component-import { display: grid; gap: 8px; min-inline-size: 0; }
.component-import pre { margin: 0; padding: 12px 16px; border: 1px solid var(--zj-border); border-radius: 10px; background: #eaf0eb59; color: #26342e; font-size: 12px; overflow-x: auto; }
.component-import pre code { font-family: Consolas, monospace; }
</style>
