<script setup lang="ts">
import { computed } from 'vue'

import { activeWork, type ProjectTeamPlan, type WorkStatus } from '../../contracts/agent-projects'
import type { ProjectTeamReceipt } from '../../contracts/agent-teams'
import { t } from '../../localization'
import { Button, StatusBadge, SurfacePanel } from '../../ui'
import ProjectTeamCheck from './ProjectTeamCheck.vue'

const props = defineProps<{
    team: ProjectTeamReceipt
    plan?: ProjectTeamPlan
    status: WorkStatus
    canCancel: boolean
    cancelling: boolean
}>()
const emit = defineEmits<{ cancel: [] }>()
const lead = computed(() => props.team.members.find((member) => member.role === 'lead'))
const members = computed(() => new Map(props.team.members.map((member) => [member.id, member])))
const others = computed(() =>
    props.team.members.filter(
        (member) => member.role !== 'lead' && !props.plan?.steps.some((step) => step.memberId === member.id),
    ),
)
const currentSteps = computed(() =>
    props.plan?.report || !activeWork(props.status) || props.status === 'queued'
        ? []
        : (props.plan?.steps.filter((step) => step.attempt && step.status === props.status) ?? []),
)
const stepNumbers = computed(() => new Map(props.plan?.steps.map((step, index) => [step.id, index + 1])))
const stepById = computed(() => new Map(props.plan?.steps.map((step) => [step.id, step])))
const report = computed(() => props.plan?.report)
const stoppedAt = computed(() => {
    const step = stepById.value.get(report.value?.stoppedStep ?? '')
    if (step) return label(step.id)
    if (report.value?.stoppedAtLead) return lead.value?.name
})

function label(id: string) {
    const step = stepById.value.get(id)
    return step ? [members.value.get(step.memberId)?.name, step.objective].filter(Boolean).join(' · ') : ''
}

function results(attempts: NonNullable<ProjectTeamPlan['report']>['reviews']) {
    return attempts.flatMap(({ stepId, attempt }) => {
        const receipt = stepById.value.get(stepId)?.receipts?.find(([number]) => number === attempt)?.[1]
        return receipt ? [{ stepId, receipt }] : []
    })
}
</script>

<template>
    <SurfacePanel as="section" variant="raised" class="team-progress" :aria-label="team.name">
        <header class="team-heading">
            <h3 dir="auto">{{ team.name }}</h3>
            <StatusBadge role="status" :tone="activeWork(status) ? 'pending' : 'neutral'">
                {{ t(`agent.work.status.${status}`) }}
            </StatusBadge>
            <Button v-if="canCancel" size="sm" variant="ghost" :loading="cancelling" @click="emit('cancel')">{{
                t('agent.work.cancel')
            }}</Button>
        </header>
        <p v-for="currentStep in currentSteps" :key="currentStep.id" class="member">
            <bdi>{{ members.get(currentStep.memberId)?.name }}</bdi>
            <bdi>{{ currentStep.objective }}</bdi>
            <span v-if="currentStep.attempt > 1">{{ t('agent.teams.attempt', { count: currentStep.attempt }) }}</span>
        </p>
        <p v-if="lead && !plan" class="member">
            <span>{{ t('agent.teams.role.lead') }}</span>
            <bdi>{{ lead.name }}</bdi>
            <bdi>{{ lead.model }}</bdi>
        </p>
        <p v-if="plan?.integrating" class="member">{{ t('agent.teams.integrationReady') }}</p>
        <details v-if="plan?.worktrees?.length && !activeWork(status)">
            <summary>{{ t('agent.teams.worktrees') }}</summary>
            <ul>
                <li v-for="path in plan.worktrees" :key="path">
                    <code dir="auto">{{ path }}</code>
                </li>
            </ul>
        </details>
        <section v-if="report" class="team-report" :aria-label="t('agent.teams.report.title')">
            <h4>{{ t('agent.teams.report.title') }}</h4>
            <p v-if="stoppedAt">
                {{ t('agent.teams.report.stoppedAt') }} · <bdi>{{ stoppedAt }}</bdi>
            </p>
            <p v-if="report.written.length" class="handoff-paths">
                <span>{{ t('agent.teams.report.written') }}</span>
                <code v-for="path in report.written" :key="path" dir="auto">{{ path }}</code>
            </p>
            <p v-else>{{ t('agent.teams.report.noWrites') }}</p>
            <p v-if="report.unconfirmed.length" class="handoff-paths">
                <span>{{ t('agent.teams.report.unconfirmed') }}</span>
                <code v-for="path in report.unconfirmed" :key="path" dir="auto">{{ path }}</code>
            </p>
            <ul v-if="report.reviews.length || report.checks.length" class="report-list">
                <li v-for="{ stepId, receipt } in results(report.reviews)" :key="stepId">
                    <p>
                        {{ t('agent.teams.role.reviewer') }} · <bdi>{{ label(stepId) }}</bdi> ·
                        {{ t(receipt.passed ? 'agent.work.status.completed' : 'agent.work.status.failed') }}
                    </p>
                    <p dir="auto">{{ receipt.summary }}</p>
                    <p class="handoff-paths">
                        <code v-for="range in new Set(receipt.evidence)" :key="range" dir="auto">{{ range }}</code>
                    </p>
                </li>
                <li v-for="{ stepId, receipt } in results(report.checks)" :key="stepId">
                    <p>
                        {{ t('agent.teams.role.tester') }} · <bdi>{{ label(stepId) }}</bdi>
                    </p>
                    <ProjectTeamCheck v-if="receipt.check" :check="receipt.check" />
                </li>
            </ul>
            <ul v-if="!report.hasReview || !report.hasTest || report.uncovered.length" class="report-list">
                <li v-for="step in report.uncovered" :key="step.stepId">
                    {{ t(`agent.teams.report.${step.reason}`) }} · <bdi>{{ label(step.stepId) }}</bdi>
                </li>
                <li v-if="!report.hasReview">{{ t('agent.teams.report.noReview') }}</li>
                <li v-if="!report.hasTest">{{ t('agent.teams.report.noTest') }}</li>
            </ul>
            <p v-if="report.unreviewed?.length" class="handoff-paths">
                <span>{{ t('agent.teams.report.unreviewed') }}</span>
                <code v-for="path in report.unreviewed" :key="path" dir="auto">{{ path }}</code>
            </p>
            <p v-if="report.untested?.length" class="handoff-paths">
                <span>{{ t('agent.teams.report.untested') }}</span>
                <code v-for="path in report.untested" :key="path" dir="auto">{{ path }}</code>
            </p>
        </section>
        <details v-if="plan?.steps.length" class="handoff">
            <summary>{{ t('agent.teams.plannedSteps', { count: plan.steps.length }) }}</summary>
            <ol>
                <li v-for="step in plan.steps" :key="step.id" class="handoff-step">
                    <div class="member">
                        <span class="step-objective" dir="auto">{{ step.objective }}</span>
                        <StatusBadge
                            :tone="
                                step.status === 'queued'
                                    ? 'neutral'
                                    : activeWork(step.status)
                                      ? 'pending'
                                      : step.status === 'failed'
                                        ? 'warning'
                                        : 'neutral'
                            "
                        >
                            {{
                                t(step.status === 'queued' ? 'agent.teams.pending' : `agent.work.status.${step.status}`)
                            }}
                        </StatusBadge>
                    </div>
                    <p v-if="members.has(step.memberId)" class="member">
                        <bdi>{{ members.get(step.memberId)?.name }}</bdi>
                        <bdi>{{ members.get(step.memberId)?.model }}</bdi>
                    </p>
                    <p v-if="step.dependsOn.length">
                        {{
                            t('agent.teams.dependsOn', {
                                steps: step.dependsOn.map((id) => stepNumbers.get(id)).join(', '),
                            })
                        }}
                    </p>
                    <p v-if="step.paths.length" class="handoff-paths">
                        <code v-for="path in step.paths" :key="path" dir="auto">{{ path }}</code>
                    </p>
                    <p>{{ t('agent.teams.acceptance') }}</p>
                    <ul class="criteria">
                        <li v-for="(condition, index) in step.acceptance" :key="index" dir="auto">{{ condition }}</li>
                    </ul>
                    <ul v-if="step.receipts?.length" class="step-results">
                        <li v-for="[attempt, result] in step.receipts" :key="attempt">
                            <p v-if="step.attempt > 1 || !result.passed">
                                {{ t('agent.teams.attempt', { count: attempt }) }} ·
                                {{ t(result.passed ? 'agent.work.status.completed' : 'agent.work.status.failed') }}
                            </p>
                            <p dir="auto">{{ result.summary }}</p>
                            <p v-if="result.changes.length || result.evidence.length" class="handoff-paths">
                                <code
                                    v-for="path in [...new Set([...result.changes, ...result.evidence])]"
                                    :key="path"
                                    dir="auto"
                                    >{{ path }}</code
                                >
                            </p>
                            <p v-if="result.check"><ProjectTeamCheck :check="result.check" /></p>
                        </li>
                    </ul>
                </li>
            </ol>
        </details>
        <details v-if="others.length">
            <summary>{{ t('agent.teams.otherMembers', { count: others.length }) }}</summary>
            <ul>
                <li v-for="member in others" :key="member.id" class="member">
                    <span>{{ t(`agent.teams.role.${member.role}`) }}</span>
                    <bdi>{{ member.name }}</bdi>
                    <bdi>{{ member.model }}</bdi>
                    <span>{{ t('agent.teams.notStarted') }}</span>
                </li>
            </ul>
        </details>
    </SurfacePanel>
</template>

<style scoped>
.team-progress {
    display: grid;
    inline-size: min(100%, 42rem);
    gap: var(--zj-space-xs);
    padding: var(--zj-space-sm);
    overflow-wrap: anywhere;
}
.team-heading,
.member {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--zj-space-xs) var(--zj-space-sm);
}
h3,
h4,
p,
ul,
ol {
    margin: 0;
}
h3,
h4 {
    font-size: var(--zj-text-control);
    font-weight: 400;
}
.member,
details,
.team-report {
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
}
.team-report {
    display: grid;
    gap: var(--zj-space-xs);
    padding-block: var(--zj-space-xs);
    border-block-start: 1px solid var(--zj-border);
}
.team-report h4 {
    color: var(--zj-ink);
}
.report-list {
    padding: 0;
}
.member bdi:first-of-type,
.step-objective {
    color: var(--zj-ink);
}
summary {
    cursor: pointer;
    inline-size: fit-content;
}
ul {
    display: grid;
    gap: var(--zj-space-xs);
    padding: var(--zj-space-xs) 0 0 var(--zj-space-sm);
    list-style: none;
}
.handoff ol {
    display: grid;
    gap: var(--zj-space-sm);
    padding: var(--zj-space-xs) 0 0 var(--zj-space-lg);
}
.handoff-step > p,
.criteria {
    margin-block-start: var(--zj-space-xs);
}
.criteria {
    padding: 0 0 0 var(--zj-space-md);
    list-style: disc;
}
.handoff-paths {
    display: flex;
    flex-wrap: wrap;
    gap: var(--zj-space-xs) var(--zj-space-sm);
}
.step-results {
    padding-inline-start: 0;
}
.step-results > li {
    border-inline-start: 1px solid var(--zj-border);
    padding-inline-start: var(--zj-space-sm);
}
</style>
