<script setup lang="ts">
import { computed, ref } from 'vue'
import { ActionRow, EmptyState, MetricCard, PageHeading, SearchField, SurfacePanel, Tabs } from '../../ui'
import { executionRecords, executionTabs, legacyNavigation, legacyRailItems } from './examples'

const props = defineProps<{ activePage: string }>()
const title = computed(() => legacyNavigation.flatMap((group) => group.items).find((item) => item.id === props.activePage)?.label
  ?? legacyRailItems.find((item) => item.id === props.activePage)?.label ?? 'Dashboard')
const activeTab = ref('workflows')
const executionQuery = ref('')
const reportOpen = ref(false)
const visibleRecords = computed(() => {
  const records = executionRecords[activeTab.value] ?? []
  const query = executionQuery.value.trim().toLowerCase()
  return query ? records.filter((record) => record.toLowerCase().includes(query)) : records
})
</script>

<template>
  <div class="legacy-dashboard" lang="en">
    <PageHeading :key="activePage" class="rg-enter" :title="title"
      :description="activePage === 'dashboard' ? 'All Your Workflows And Permissions In One Place' : undefined" />
    <template v-if="activePage === 'dashboard'">
      <div class="dashboard-overview rg-enter">
        <MetricCard label="Executions" :value="340" change="204%" />
        <ActionRow class="report-link" :label="reportOpen ? 'Hide Report' : 'See Report'" :aria-expanded="reportOpen"
          aria-controls="legacy-execution-report" @click="reportOpen = !reportOpen" />
        <Transition name="rg-reveal">
          <div v-show="reportOpen" id="legacy-execution-report" class="rg-reveal" :inert="!reportOpen">
            <div class="rg-reveal-inner">
              <SurfacePanel class="report-details" variant="quiet">
                <dl><div><dt>Total executions</dt><dd>340</dd></div><div><dt>Change</dt><dd>+204%</dd></div></dl>
              </SurfacePanel>
            </div>
          </div>
        </Transition>
      </div>
      <section class="execution-section rg-enter" aria-labelledby="legacy-executions-title">
        <h2 id="legacy-executions-title">Executions</h2>
        <Tabs v-model="activeTab" :items="executionTabs" label="Execution views" v-slot="{ active }">
          <SearchField v-model="executionQuery" label="Search executions" variant="outline" class="execution-search" />
          <SurfacePanel class="execution-panel" corners>
            <EmptyState v-if="active.id === 'workflows' && !executionQuery.trim()" class="rg-enter"
              title="Workflow activity will appear here." description="Use search to find a workflow." />
            <ul v-else-if="visibleRecords.length" :key="active.id" class="record-list rg-enter" :aria-label="active.label">
              <li v-for="record in visibleRecords" :key="record">{{ record }}</li>
            </ul>
            <EmptyState v-else class="rg-enter" title="No matching results" role="status" />
          </SurfacePanel>
        </Tabs>
      </section>
    </template>
    <SurfacePanel v-else :key="activePage" as="section" class="secondary-panel rg-enter" variant="quiet" :aria-label="title">
      <EmptyState title="No items yet" />
    </SurfacePanel>
  </div>
</template>

<style scoped>
.legacy-dashboard { padding: 32px 30px 30px; }
.execution-section h2 { margin: 0; font-size: 24px; line-height: 1.17; letter-spacing: -.55px; }
.dashboard-overview { margin-top: 42px; }
.report-link { margin-top: 16px; }
.report-details, .secondary-panel { --rg-panel-padding: 14px; }
.report-details { margin-top: 10px; }
.report-details dl { display: flex; flex-wrap: wrap; gap: 22px; margin: 0; }
.report-details dd { margin: 0; }
.secondary-panel { margin-top: 25px; }
.execution-section { margin-top: 49px; }
.execution-section .tabs { margin-top: 14px; }
.execution-search { margin-top: 16px; }
.execution-panel { --rg-panel-padding: 20px; --rg-panel-radius: 8px; display: grid; align-items: center; min-height: 316px; margin-top: 18px; }
.record-list { align-self: start; margin: 0; padding: 0; list-style: none; }
.record-list li { padding: 9px 2px; border-bottom: 1px solid var(--rg-border); }
@media (max-width: 1050px) { .legacy-dashboard { padding-inline: 20px; } }
@media (max-width: 760px) {
  .legacy-dashboard { padding-inline: 13px; }
  .execution-section { margin-top: 28px; }
  .dashboard-overview { margin-top: 25px; }
}
</style>
