<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue'

import { teamRoles, type AgentTeam, type TeamMember, type TeamRole } from '../../contracts/agent-teams'
import type { Service } from '../../contracts/agent-provider'
import { t } from '../../localization'
import type { Workspace } from '../../shared/workspace'
import {
    Button,
    Dialog,
    IconButton,
    SectionHeader,
    SelectField,
    SurfacePanel,
    Switch,
    TextField,
    TextareaField,
    ZhijianIcons,
} from '../../ui'

type Library = { teams: AgentTeam[] }
type Snapshot = { version: number; data: Library }

const props = defineProps<{ workspace: Workspace; service?: Service }>()
const snapshot = shallowRef<Snapshot>()
const draft = ref<AgentTeam>()
const memberId = ref('')
const error = ref<'' | 'readFailed' | 'changed' | 'saveFailed'>('')
const saving = ref(false)
const confirmDelete = ref(false)
const roster = ref<HTMLElement>()
const teams = computed(() => snapshot.value?.data.teams ?? [])
const member = computed(() => draft.value?.members.find((entry) => entry.id === memberId.value))
const available = computed(() =>
    [...new Set([props.service?.model, ...(props.service?.models ?? [])])].filter((id): id is string => !!id),
)
const modelOptions = computed(() => {
    const id = member.value?.model
    return [
        { value: '', label: t('agent.teams.defaultModel') },
        ...available.value.map((value) => ({ value, label: value })),
        ...(id && !available.value.includes(id)
            ? [{ value: id, label: `${id} · ${t('agent.teams.unavailable')}` }]
            : []),
    ]
})
const roleOptions = computed(() =>
    teamRoles.filter((role) => role !== 'lead').map((value) => ({ value, label: roleLabel(value) })),
)
const saved = computed(() => teams.value.some((team) => team.id === draft.value?.id))
const valid = computed(() => !!draft.value?.name.trim() && draft.value.members.every((item) => item.name.trim()))
const roleLabel = (role: TeamRole) => t(`agent.teams.role.${role}`)

async function load() {
    const scope = props.workspace.current.value
    if (!scope) return
    error.value = ''
    try {
        const current = await props.workspace.run<Snapshot | null>('readObject', { kind: 'agentTeams' }, scope)
        if (scope === props.workspace.current.value) snapshot.value = current ?? { version: 0, data: { teams: [] } }
    } catch {
        if (scope === props.workspace.current.value) error.value = 'readFailed'
    }
}

watch(
    () => props.workspace.current.value,
    () => {
        draft.value = undefined
        snapshot.value = undefined
        saving.value = false
        error.value = ''
        void load()
    },
    { immediate: true, flush: 'sync' },
)

function makeMember(role: TeamRole): TeamMember {
    return { id: crypto.randomUUID(), name: '', role, model: '', instructions: '' }
}

function edit(team?: AgentTeam) {
    if (!snapshot.value || saving.value) return
    draft.value = team
        ? { ...team, members: team.members.map((item) => ({ ...item })) }
        : { id: crypto.randomUUID(), name: '', members: [makeMember('lead')] }
    memberId.value = draft.value.members[0].id
    confirmDelete.value = false
    error.value = ''
}

function addMember() {
    if (!draft.value || draft.value.members.length >= 12) return
    const next = makeMember('developer')
    draft.value.members.push(next)
    memberId.value = next.id
    void nextTick(() => roster.value?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus())
}

function removeMember() {
    if (!member.value || member.value.role === 'lead' || !draft.value) return
    draft.value.members = draft.value.members.filter((item) => item.id !== memberId.value)
    memberId.value = draft.value.members[0].id
    void nextTick(() => roster.value?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus())
}

function close() {
    if (saving.value) return
    draft.value = undefined
    if (error.value === 'changed') void load()
    else error.value = ''
}

async function save(remove = false) {
    const scope = props.workspace.current.value
    const current = snapshot.value
    const team = draft.value
    if (!scope || !current || !team || saving.value || (!remove && !valid.value)) return
    const normalized = {
        ...team,
        name: team.name.trim(),
        members: team.members.map((item) => ({
            ...item,
            name: item.name.trim(),
            instructions: item.instructions.trim(),
        })),
    }
    const before = current.data.teams
    const next = remove
        ? before.filter((item) => item.id !== team.id)
        : saved.value
          ? before.map((item) => (item.id === team.id ? normalized : item))
          : [...before, normalized]
    const data = { teams: next }
    saving.value = true
    error.value = ''
    try {
        const version = await props.workspace.run<number>(
            'writeObject',
            { kind: 'agentTeams', version: current.version, data },
            scope,
        )
        if (scope !== props.workspace.current.value) return
        snapshot.value = { version, data }
        draft.value = undefined
    } catch (reason) {
        if (scope === props.workspace.current.value)
            error.value = (reason as { code?: string })?.code === 'conflict' ? 'changed' : 'saveFailed'
    } finally {
        if (scope === props.workspace.current.value) saving.value = false
    }
}
</script>

<template>
    <SurfacePanel as="section" variant="raised" class="teams-panel" aria-labelledby="agent-teams-title">
        <SectionHeader heading-id="agent-teams-title" :title="t('agent.teams.title')">
            <template #actions>
                <Button size="sm" :disabled="!snapshot || saving || teams.length >= 24" @click="edit()">
                    <template #icon><ZhijianIcons.PlusIcon class="zj-icon" /></template>
                    {{ t('agent.teams.new') }}
                </Button>
            </template>
        </SectionHeader>
        <div v-if="!snapshot" class="team-status">
            <p :role="error ? 'alert' : 'status'">{{ t(error ? 'agent.teams.readFailed' : 'common.loading') }}</p>
            <Button v-if="error" size="sm" variant="ghost" @click="load">{{ t('agent.retry') }}</Button>
        </div>
        <p v-else-if="!teams.length" class="team-status">{{ t('agent.teams.empty') }}</p>
        <ul v-else class="team-list">
            <li v-for="team in teams" :key="team.id">
                <button class="team-card" type="button" @click="edit(team)">
                    <span class="team-monogram" aria-hidden="true">{{ Array.from(team.name)[0] }}</span>
                    <span class="team-summary">
                        <span class="team-name">{{ team.name }}</span>
                        <span class="team-preview">{{
                            team.enabled === false
                                ? t('agent.teams.disabled')
                                : team.members.map((item) => item.name).join(' · ')
                        }}</span>
                    </span>
                    <ZhijianIcons.ChevronRightIcon class="zj-icon" aria-hidden="true" />
                </button>
            </li>
        </ul>
        <Dialog
            v-if="draft && member"
            :open="true"
            :title="t(saved ? 'agent.teams.edit' : 'agent.teams.new')"
            :close-label="t('common.closeDialog')"
            :dismissible="!saving"
            size="lg"
            @update:open="close"
        >
            <form id="agent-team-form" class="team-form" @submit.prevent="save()">
                <TextField
                    v-model="draft.name"
                    :label="t('agent.teams.name')"
                    maxlength="64"
                    :disabled="saving"
                    required
                />
                <Switch
                    v-if="saved"
                    :model-value="draft.enabled !== false"
                    :label="t('agent.teams.enabled')"
                    :disabled="saving"
                    @update:model-value="draft.enabled = $event"
                />
                <div class="team-editor">
                    <div class="team-roster">
                        <div class="roster-heading">
                            <span>{{ t('agent.teams.members') }}</span>
                            <IconButton
                                :label="t('agent.teams.addMember')"
                                :icon="ZhijianIcons.PlusIcon"
                                size="sm"
                                :disabled="saving || draft.members.length >= 12"
                                @click="addMember"
                            />
                        </div>
                        <div ref="roster" class="roster-list">
                            <button
                                v-for="(item, index) in draft.members"
                                :key="item.id"
                                type="button"
                                class="roster-entry"
                                :aria-pressed="item.id === member.id"
                                :disabled="saving"
                                @click="memberId = item.id"
                            >
                                <span class="member-index" aria-hidden="true">{{
                                    String(index + 1).padStart(2, '0')
                                }}</span>
                                <span class="team-summary">
                                    <span class="team-name">{{ item.name || roleLabel(item.role) }}</span>
                                    <span class="team-preview">{{ item.model || t('agent.teams.defaultModel') }}</span>
                                </span>
                            </button>
                        </div>
                    </div>
                    <div :key="member.id" class="member-form">
                        <div class="member-heading">
                            <span>{{ roleLabel(member.role) }}</span>
                            <Button
                                v-if="member.role !== 'lead'"
                                size="sm"
                                variant="ghost"
                                :disabled="saving"
                                @click="removeMember"
                            >
                                {{ t('agent.teams.removeMember') }}
                            </Button>
                        </div>
                        <div class="member-fields">
                            <TextField
                                v-model="member.name"
                                :label="t('agent.teams.memberName')"
                                maxlength="48"
                                :disabled="saving"
                                required
                            />
                            <SelectField
                                v-if="member.role !== 'lead'"
                                v-model="member.role"
                                :label="t('agent.teams.roleLabel')"
                                :options="roleOptions"
                                :disabled="saving"
                                truncate
                            />
                        </div>
                        <SelectField
                            v-model="member.model"
                            :label="t('agent.teams.model')"
                            :options="modelOptions"
                            :disabled="saving"
                            truncate
                        />
                        <TextareaField
                            v-model="member.instructions"
                            :label="t('agent.teams.instructions')"
                            maxlength="1600"
                            :rows="3"
                            :disabled="saving"
                        />
                    </div>
                </div>
                <p v-if="error" class="team-status" role="alert">{{ t(`agent.teams.${error}`) }}</p>
            </form>
            <template #footer>
                <div class="team-footer">
                    <template v-if="confirmDelete">
                        <span role="status">{{ t('agent.teams.confirmDelete') }}</span>
                        <Button variant="ghost" :disabled="saving" @click="confirmDelete = false">{{
                            t('common.cancel')
                        }}</Button>
                        <Button variant="primary" :disabled="saving" @click="save(true)">{{
                            t('agent.teams.delete')
                        }}</Button>
                    </template>
                    <template v-else>
                        <Button
                            v-if="saved"
                            class="team-delete"
                            variant="ghost"
                            :disabled="saving"
                            @click="confirmDelete = true"
                            >{{ t('agent.teams.delete') }}</Button
                        >
                        <Button variant="ghost" :disabled="saving" @click="close">{{ t('common.cancel') }}</Button>
                        <Button variant="primary" type="submit" form="agent-team-form" :disabled="!valid || saving">{{
                            t('common.save')
                        }}</Button>
                    </template>
                </div>
            </template>
        </Dialog>
    </SurfacePanel>
</template>

<style scoped>
.teams-panel {
    display: grid;
    gap: var(--zj-space-md);
}
.team-list {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
    gap: var(--zj-space-sm);
    padding: 0;
    margin: 0;
    list-style: none;
}
.team-list > li,
.team-summary {
    min-width: 0;
}
.team-card,
.roster-entry {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--zj-space-sm);
    width: 100%;
    padding: var(--zj-space-sm);
    color: var(--zj-ink);
    background: transparent;
    border: 1px solid var(--zj-border);
    border-radius: var(--zj-radius);
    text-align: start;
    font: inherit;
    cursor: pointer;
}
.team-card:hover,
.roster-entry:hover,
.roster-entry[aria-pressed='true'] {
    background: color-mix(in srgb, var(--zj-control-on) 11%, transparent);
}
.team-card:focus-visible,
.roster-entry:focus-visible {
    outline: 2px solid var(--zj-focus);
    outline-offset: -2px;
}
.team-monogram,
.member-index {
    display: grid;
    place-items: center;
    width: 2rem;
    height: 2rem;
    border-radius: var(--zj-radius);
    background: color-mix(in srgb, var(--zj-control-on) 18%, transparent);
}
.member-index {
    width: 1.65rem;
    height: 1.65rem;
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
}
.team-summary {
    display: grid;
    gap: 0.15rem;
}
.team-name,
.team-preview {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
}
.team-status,
.team-preview {
    color: var(--zj-ui-muted);
    font-size: 0.85rem;
    margin: 0;
}
.team-editor {
    display: grid;
    grid-template-columns: minmax(9rem, 0.75fr) minmax(0, 2fr);
    gap: var(--zj-space-md);
}
.team-form,
.member-form,
.roster-list {
    display: grid;
    gap: var(--zj-space-sm);
}
.team-roster,
.member-form {
    min-width: 0;
    padding: var(--zj-space-sm);
    border: 1px solid var(--zj-border);
    border-radius: var(--zj-radius);
}
.roster-heading,
.member-heading,
.team-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--zj-space-sm);
}
.team-footer {
    flex: 1;
    flex-wrap: wrap;
    justify-content: flex-end;
}
.team-delete {
    margin-inline-end: auto;
}
.roster-list {
    max-block-size: 15rem;
    overflow: auto;
}
.roster-entry {
    grid-template-columns: auto minmax(0, 1fr);
    border-color: transparent;
}
.roster-entry[aria-pressed='true'] {
    border-color: color-mix(in srgb, var(--zj-control-on) 45%, transparent);
}
.member-fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr));
    gap: var(--zj-space-sm);
}
@media (max-width: 550px) {
    .team-editor {
        grid-template-columns: 1fr;
    }
}
</style>
