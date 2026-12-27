import { activeLocale, t, type MessageKey } from '../../localization'
import type { AccountOperation } from '../../contracts/account-service'

const messages = {
    invite_invalid: 'errors.invite_invalid',
    username_unavailable: 'errors.username_unavailable',
    invalid_credentials: 'errors.invalid_credentials',
    account_unavailable: 'errors.account_unavailable',
    sign_in_required: 'errors.sign_in_required',
    session_expired: 'errors.session_expired',
    forbidden: 'errors.forbidden',
    admin_required: 'errors.admin_required',
    project_not_found: 'errors.project_not_found',
    project_archived_tasks: 'errors.project_archived_tasks',
    task_already_added: 'errors.task_already_added',
    task_already_exists: 'errors.task_already_exists',
    task_not_found: 'errors.task_not_found',
    project_archived_target: 'errors.project_archived_target',
    task_already_in_project: 'errors.task_already_in_project',
    task_position_invalid: 'errors.task_position_invalid',
    inbox_managed: 'errors.inbox_managed',
    project_already_exists: 'errors.project_already_exists',
    project_archived_edit: 'errors.project_archived_edit',
    project_archived_reorder: 'errors.project_archived_reorder',
    project_position_invalid: 'errors.project_position_invalid',
    task_list_full: 'errors.task_list_full',
    archived_task_not_found: 'errors.archived_task_not_found',
    archived_task_already_active: 'errors.archived_task_already_active',
    archived_task_in_board: 'errors.archived_task_in_board',
    bookmark_count_limit: 'errors.bookmark_count_limit',
    bookmark_storage_full: 'errors.bookmark_storage_full',
    note_recovery_disabled: 'notes.recoveryDisabled',
    note_recovery_invalid: 'notes.recoveryInvalid',
    note_duplicate_ids: 'errors.note_duplicate_ids',
    note_invalid_tree: 'errors.note_invalid_tree',
    note_body_missing: 'errors.note_body_missing',
    note_body_too_large: 'errors.note_body_too_large',
    note_body_invalid: 'errors.note_body_invalid',
    note_staging_full: 'errors.note_staging_full',
    note_catalog_full: 'errors.note_catalog_full',
    note_upload_incomplete: 'errors.note_upload_incomplete',
    invite_not_revocable: 'errors.invite_not_revocable',
    user_not_found: 'errors.user_not_found',
    admin_server_only: 'errors.admin_server_only',
    habit_storage_invalid: 'errors.habit_storage_invalid',
    habit_revision_limit: 'errors.habit_revision_limit',
    habit_duplicate_change: 'errors.habit_duplicate_change',
    habit_change_forbidden: 'errors.habit_change_forbidden',
    habit_entry_invalid: 'errors.habit_entry_invalid',
    invalid_input: 'errors.invalid_input',
    rate_limited: 'errors.rate_limited',
    invalid_request: 'errors.invalid_request',
    payload_too_large: 'errors.payload_too_large',
    service_unavailable: 'errors.service_unavailable',
    response_too_large: 'errors.response_too_large',
    response_unreadable: 'errors.response_unreadable',
    not_aye: 'account.notAye',
    invalid_response: 'account.invalidResponse',
    invalid_origin: 'account.invalidOrigin',
    https_required: 'account.requireHttps',
    network: 'account.networkError',
    bookmark_host_invalid: 'errors.bookmark_host_invalid',
    note_hash_invalid: 'errors.note_hash_invalid',
} as const satisfies Record<string, MessageKey>

export function serviceErrorKey(code: unknown): MessageKey | undefined {
    return typeof code === 'string' && Object.hasOwn(messages, code)
        ? messages[code as keyof typeof messages]
        : undefined
}

export function serviceErrorText(
    status: number,
    operation: AccountOperation,
    data: { code?: unknown; error?: unknown } | null,
) {
    if (status === 404 && ['overview', 'batches', 'sessions', 'revokeSession'].includes(operation))
        return t('admin.unsupported')
    const key = serviceErrorKey(data?.code)
    if (key) return t(key)
    // Older services return only a Chinese message. Keep it for Chinese rather than guessing from its wording.
    if (activeLocale.value === 'zh-CN' && typeof data?.error === 'string' && data.error) return data.error
    if (status === 401) return t(operation === 'login' ? 'errors.invalid_credentials' : 'errors.session_expired')
    if (status === 403) return t('errors.forbidden')
    if (status === 404) return t('errors.not_found')
    if (status === 409) {
        if (operation === 'register') return t('errors.username_unavailable')
        return t(operation === 'updateBookmarks' ? 'errors.bookmark_storage_full' : 'errors.conflict')
    }
    if (status === 413) return t('errors.payload_too_large')
    if (status === 429) return t('errors.rate_limited')
    if (status >= 500) return t('errors.service_unavailable')
    return t('account.requestFailed')
}
