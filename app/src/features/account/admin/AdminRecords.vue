<script setup lang="ts">
import { computed, ref } from 'vue'
import { formatDateTime, t } from '../../../localization'
import { ActionMenu, Button, Dialog, IconButton, StatusBadge, ZhijianIcons } from '../../../ui'
import {
    eventName,
    inviteStates,
    type AdminCollection,
    type AdminRecord,
    type Destination,
    type Permission,
    type UserChange,
} from './admin-api'

const props = defineProps<{
    loading: boolean
    view: AdminCollection
    title: string
    rows: AdminRecord[]
    permissions: Permission[]
}>()
const emit = defineEmits<{
    open: [destination: Destination]
    change: [record: AdminRecord, operation: UserChange['action'] | 'revoke-invite' | 'revoke-session']
}>()
const columns = {
    users: [
        ['username', 'account.username'],
        ['enabled', 'admin.status'],
        ['last_login', 'admin.lastLogin'],
        ['note', 'admin.note'],
    ],
    invites: [
        ['suffix', 'admin.suffix'],
        ['batch', 'admin.batch'],
        ['status', 'admin.status'],
        ['expires_at', 'admin.expiresAt'],
        ['redeemed_by', 'admin.redeemedBy'],
    ],
    batches: [
        ['batch', 'admin.batch'],
        ['issued', 'admin.issued'],
        ['used', 'admin.inviteUsed'],
        ['available', 'admin.inviteAvailable'],
    ],
    sessions: [
        ['username', 'admin.owner'],
        ['device', 'admin.device'],
        ['client_version', 'admin.clientVersion'],
        ['created_at', 'admin.loginAt'],
        ['expires_at', 'admin.expiresAt'],
    ],
    workspaces: [
        ['username', 'admin.owner'],
        ['created_at', 'admin.createdAt'],
        ['last_login', 'admin.lastLogin'],
        ['sessions', 'admin.sessions'],
        ['client_version', 'admin.clientVersion'],
    ],
    audit: [
        ['created_at', 'admin.time'],
        ['username', 'admin.actor'],
        ['action', 'admin.event'],
        ['target', 'admin.target'],
    ],
} as const
const userFields = [
    ['username', 'account.username'],
    ['nickname', 'admin.nickname'],
    ['role', 'admin.role'],
    ['enabled', 'admin.status'],
    ['created_at', 'admin.registeredAt'],
    ['last_login', 'admin.lastLogin'],
    ['batch', 'admin.batch'],
    ['sessions', 'admin.sessions'],
    ['note', 'admin.note'],
] as const
const detail = ref<AdminRecord>()
const expanded = ref(false)
const editing = computed(() => props.permissions.includes('users'))
const revoking = computed(() => props.permissions.includes('sessions'))
function show(row: AdminRecord) {
    detail.value = row
    expanded.value = true
}
function actions(row: AdminRecord) {
    const items = []
    if (editing.value)
        items.push(
            row.enabled ? { id: 'disable', label: t('admin.disabled') } : { id: 'enable', label: t('common.restore') },
        )
    if (revoking.value) items.push({ id: 'revoke', label: t('admin.revokeAll') })
    return items
}
function select(row: AdminRecord, operation: string) {
    if (operation === 'disable' || operation === 'enable' || operation === 'revoke') emit('change', row, operation)
}
function cell(row: AdminRecord, key: string) {
    const value = row[key]
    if (key === 'action') return eventName(value)
    if (key === 'enabled') return t(value ? 'admin.enabled' : 'admin.disabledStatus')
    if (key === 'role') return t(value === 'admin' ? 'admin.manager' : 'admin.member')
    if (key === 'status')
        return t(
            Object.hasOwn(inviteStates, String(value))
                ? inviteStates[value as keyof typeof inviteStates]
                : 'admin.unknownStatus',
        )
    if (['created_at', 'expires_at', 'last_login'].includes(key) && typeof value === 'string')
        return formatDateTime(value)
    return value === '' ? '—' : (value ?? '—')
}
</script>

<template>
    <div
        class="records"
        :inert="loading"
        :aria-busy="loading"
        tabindex="0"
        role="region"
        :aria-label="t('admin.scrollList', { title })"
    >
        <table :aria-label="t('admin.list', { title })">
            <thead>
                <tr>
                    <th v-for="[key, label] in columns[view]" :key="key" scope="col" :class="key">{{ t(label) }}</th>
                    <th v-if="view !== 'audit'" scope="col" class="last">{{ t('admin.actions') }}</th>
                </tr>
            </thead>
            <tbody>
                <tr v-for="row in rows" :key="row.id">
                    <td v-for="[key] in columns[view]" :key="key" :class="key">
                        <button
                            v-if="view === 'users' && key === 'username'"
                            class="identity"
                            type="button"
                            @click="show(row)"
                        >
                            <img
                                v-if="typeof row.avatar === 'string' && row.avatar.startsWith('data:image/png;base64,')"
                                alt=""
                                :src="row.avatar"
                            />
                            <i v-else aria-hidden="true">{{ Array.from(String(row.nickname || row.username))[0] }}</i>
                            <span
                                >{{ row.nickname || row.username }}<small>{{ row.username }}</small></span
                            >
                        </button>
                        <StatusBadge v-else-if="key === 'enabled'" dot :tone="row.enabled ? 'success' : 'danger'">{{
                            cell(row, key)
                        }}</StatusBadge>
                        <StatusBadge
                            v-else-if="key === 'status'"
                            :tone="
                                row.status === 'available'
                                    ? 'success'
                                    : row.status === 'expired'
                                      ? 'warning'
                                      : row.status === 'revoked'
                                        ? 'danger'
                                        : 'neutral'
                            "
                            >{{ cell(row, key) }}</StatusBadge
                        >
                        <StatusBadge
                            v-else-if="key === 'action'"
                            :tone="
                                ['user.disable', 'invite.revoke', 'user.revokeSession', 'user.revoke'].includes(
                                    String(row.action),
                                )
                                    ? 'warning'
                                    : 'neutral'
                            "
                            >{{ eventName(row.action) }}</StatusBadge
                        >
                        <button v-else-if="key === 'target'" class="target-link" type="button" @click="show(row)">
                            {{ row.target_name || row.target || t('admin.logDetails') }}
                        </button>
                        <span v-else-if="key === 'note'" class="preview">{{ cell(row, key) }}</span>
                        <template v-else>{{ cell(row, key) }}</template>
                    </td>
                    <td v-if="view === 'users'" class="last">
                        <span v-if="row.role === 'admin'" class="muted">{{ t('admin.managedServer') }}</span>
                        <div v-else-if="editing || revoking" class="tools">
                            <Button v-if="editing" size="sm" @click="emit('change', row, 'edit')">{{
                                t('common.edit')
                            }}</Button>
                            <ActionMenu
                                :label="t('admin.more', { name: String(row.username) })"
                                :items="actions(row)"
                                @select="select(row, $event)"
                                v-slot="{ triggerAttrs, openMenu }"
                            >
                                <IconButton
                                    v-bind="triggerAttrs"
                                    :icon="ZhijianIcons.MoreHorizontalIcon"
                                    size="sm"
                                    :label="t('admin.more', { name: String(row.username) })"
                                    @click="openMenu"
                                />
                            </ActionMenu>
                        </div>
                        <span v-else>{{ t('admin.readOnly') }}</span>
                    </td>
                    <td v-else-if="view === 'invites'" class="last">
                        <Button
                            v-if="row.status === 'available' && permissions.includes('invites')"
                            size="sm"
                            @click="emit('change', row, 'revoke-invite')"
                            >{{ t('admin.revoke') }}</Button
                        >
                        <span v-else>—</span>
                    </td>
                    <td v-else-if="view === 'sessions'" class="last">
                        <Button
                            v-if="row.role === 'member' && revoking"
                            size="sm"
                            @click="emit('change', row, 'revoke-session')"
                            >{{ t('admin.revoke') }}</Button
                        >
                        <span v-else>—</span>
                    </td>
                    <td v-else-if="view === 'batches'" class="last">
                        <Button
                            size="sm"
                            @click="emit('open', { view: 'invites', filters: { batch: String(row.batch) } })"
                            >{{ t('admin.batchCodes') }}</Button
                        >
                    </td>
                    <td v-else-if="view === 'workspaces'" class="last">
                        <Button
                            size="sm"
                            @click="
                                emit('open', {
                                    view: 'sessions',
                                    filters: { match: 'exact' },
                                    search: String(row.username),
                                })
                            "
                            >{{ t('admin.seeDevices') }}</Button
                        >
                    </td>
                </tr>
            </tbody>
        </table>
    </div>
    <Dialog
        class="record-drawer"
        v-model:open="expanded"
        :title="t(view === 'users' ? 'admin.details' : 'admin.logDetails')"
        :close-label="t('common.closeDialog')"
    >
        <template v-if="detail">
            <dl>
                <template v-for="[key, label] in view === 'users' ? userFields : columns.audit" :key="key">
                    <dt>{{ t(label) }}</dt>
                    <dd>{{ key === 'target' ? detail.target_name || '—' : cell(detail, key) }}</dd>
                </template>
                <template v-if="view === 'audit'"
                    ><dt>{{ t('admin.targetId') }}</dt>
                    <dd>{{ detail.target }}</dd></template
                >
            </dl>
            <Button
                v-if="view === 'users'"
                @click="
                    emit('open', { view: 'sessions', filters: { match: 'exact' }, search: String(detail.username) })
                "
                >{{ t('admin.seeDevices') }}</Button
            >
        </template>
    </Dialog>
</template>

<style scoped>
.records {
    min-inline-size: 0;
    overflow: auto;
}
.records:focus-visible {
    outline: 2px solid var(--zj-focus);
    outline-offset: -2px;
}
table {
    inline-size: 100%;
    border-collapse: collapse;
}
th,
td {
    text-align: start;
    font-weight: 400;
    padding: 9px 7px;
    border-bottom: 1px solid var(--zj-border);
    overflow-wrap: anywhere;
}
th {
    color: var(--zj-ui-muted);
    background: var(--zj-control-track);
}
tr:hover td {
    background: color-mix(in srgb, var(--zj-control-track) 50%, transparent);
}
th,
.suffix,
.status,
.enabled,
.last,
.action {
    white-space: nowrap;
    overflow-wrap: normal;
}
.last {
    text-align: end;
    width: 1%;
}
.tools,
.identity {
    display: flex;
    align-items: center;
    gap: 6px;
}
.tools {
    justify-content: end;
}
.identity,
.target-link {
    border: 0;
    text-align: start;
    cursor: pointer;
    padding: 0;
    background: none;
    font: inherit;
    color: inherit;
}
.identity {
    min-width: 108px;
    max-width: 220px;
    gap: 9px;
}
.identity i,
.identity img {
    display: grid;
    place-items: center;
    flex: 0 0 30px;
    width: 30px;
    height: 30px;
    border-radius: 50%;
    background: var(--zj-control-track);
    font-style: normal;
}
.identity small,
.muted {
    display: block;
    color: var(--zj-ui-muted);
    font-size: var(--zj-text-caption);
}
.identity:hover span,
.target-link {
    text-decoration: underline;
    text-underline-offset: 3px;
}
.preview,
.target-link {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
}
.device {
    min-width: 68px;
}
.note {
    max-width: 220px;
}
.record-drawer {
    margin: 12px 12px 12px auto;
    height: calc(100dvh - 32px);
}
.record-drawer :deep(.zj-dialog-frame) {
    height: 100%;
}
dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 15px 20px;
    margin: 0 0 20px;
    font-size: var(--zj-text-control);
}
dt {
    color: var(--zj-ui-muted);
}
dd {
    margin: 0;
    overflow-wrap: anywhere;
    user-select: text;
}
@container (width < 690px) {
    th,
    td {
        padding: 7px 5px;
    }
    .note {
        display: none;
    }
    .created_at,
    .expires_at,
    .last_login {
        min-width: 100px;
    }
}
</style>
