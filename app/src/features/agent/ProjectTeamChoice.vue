<script setup lang="ts">
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue'

import type { Service } from '../../contracts/agent-provider'
import type { AgentTeam, AgentTeamLibrary, ProjectTeamSelection } from '../../contracts/agent-teams'
import { t } from '../../localization'
import type { Workspace } from '../../shared/workspace'
import { Button, ContextMenu, ZhijianIcons, type ContextMenuItem } from '../../ui'

const props = defineProps<{ workspace?: Workspace; service?: Service; visible: boolean; disabled?: boolean }>()
const draft = defineModel<(ProjectTeamSelection & { name: string }) | undefined>()
const menu = useTemplateRef('menu')
const library = shallowRef<AgentTeamLibrary>()
const loading = ref(false)
const failed = ref(false)
const space = computed(() => props.workspace?.current.value)
const teams = computed(() => library.value?.data.teams ?? [])
const models = computed(() => new Set([props.service?.model, ...(props.service?.models ?? [])].filter(Boolean)))
const unavailable = (team: AgentTeam) =>
    team.members.some((member) => !models.value.has(member.model || props.service?.model))
const selected = computed(() =>
    draft.value?.lease === space.value?.lease && draft.value?.version === library.value?.version
        ? teams.value.find((team) => team.id === draft.value?.id)
        : undefined,
)
const problem = computed(() => {
    if (!draft.value) return ''
    if (loading.value) return 'common.loading'
    if (failed.value) return 'agent.teams.readFailed'
    if (!selected.value || selected.value.enabled === false) return 'agent.teams.reselect'
    if (unavailable(selected.value)) return 'agent.teams.modelsMissing'
    return ''
})
const selection = computed(() => {
    if (!draft.value || problem.value) return
    const { id, version, lease } = draft.value
    return { id, version, lease }
})

let revision = 0
async function refresh() {
    const id = ++revision
    const scope = space.value
    const workspace = props.workspace
    library.value = undefined
    failed.value = false
    loading.value = false
    if (!workspace || !scope || !props.visible) return
    loading.value = true
    try {
        const result = await workspace.run<AgentTeamLibrary | null>('readObject', { kind: 'agentTeams' }, scope)
        if (id === revision) library.value = result ?? undefined
    } catch {
        if (id === revision) failed.value = true
    } finally {
        if (id === revision) loading.value = false
    }
}
watch(
    [space, () => props.visible],
    () => {
        menu.value?.close()
        void refresh()
    },
    { immediate: true, flush: 'sync' },
)
watch([() => props.service, () => props.disabled], () => menu.value?.close())

function open(event: MouseEvent) {
    const actions: ContextMenuItem[] = [
        { id: 'solo', label: t('agent.teams.solo'), checked: !draft.value },
        ...teams.value.map((team) => ({
            id: team.id,
            label: team.name,
            hint:
                team.enabled === false
                    ? t('agent.teams.disabled')
                    : unavailable(team)
                      ? t('agent.teams.modelsMissing')
                      : t('agent.teams.execution'),
            checked: selected.value?.id === team.id,
            disabled: team.enabled === false || unavailable(team),
        })),
    ]
    if (failed.value) actions.push({ id: 'refresh', label: t('agent.reload'), checked: false })
    void menu.value?.show(event, 'team', actions)
}

function choose(_menu: string, id: string) {
    if (id === 'refresh') {
        void refresh()
    } else if (id === 'solo') {
        draft.value = undefined
    } else {
        const team = teams.value.find((team) => team.id === id)
        if (team && team.enabled !== false && !unavailable(team) && library.value && space.value) {
            draft.value = { id, version: library.value.version, lease: space.value.lease, name: team.name }
        }
    }
}
defineExpose({ selection, problem, refresh })
</script>

<template>
    <template v-if="visible && (teams.length || draft || failed)">
        <Button
            size="sm"
            variant="ghost"
            class="team-choice"
            :title="draft ? `${draft.name} · ${t('agent.teams.execution')}` : t('agent.teams.solo')"
            :aria-label="t('agent.teams.choose', { name: draft?.name || t('agent.teams.solo') })"
            :aria-expanded="menu?.opened ?? false"
            :disabled="disabled"
            aria-haspopup="menu"
            @click="open"
        >
            <ZhijianIcons.AgentIcon class="zj-icon" aria-hidden="true" />
            <span>{{ draft?.name || t('agent.teams.solo') }}</span>
            <ZhijianIcons.ChevronDownIcon class="zj-icon" aria-hidden="true" />
        </Button>
        <ContextMenu ref="menu" @choose="choose" />
    </template>
</template>

<style scoped>
.team-choice {
    flex: 0 1 auto;
    min-inline-size: 0;
    max-inline-size: 10rem;
}
.team-choice span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.team-choice .zj-icon {
    flex: none;
    inline-size: 14px;
    block-size: 14px;
}
</style>
