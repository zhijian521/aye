import { ref, shallowRef } from 'vue'
import { AccountHttpError, AccountNetworkError } from '../../contracts/account-service'
import { t } from '../../localization'
import type { Workspace, Space } from '../../shared/workspace'

import type { Exchange, ExchangeCursor, Outgoing } from '../../contracts/todo-exchange'

export function createTransfer(
    workspace: Workspace,
    open: () => Promise<Space>,
    connect: () => Exchange | undefined,
    onPublish?: () => void,
) {
    const busy = ref(false)
    const failure = ref('')
    const lastSuccess = ref(0)
    type ReceiptStatus = 'synced' | 'syncFailed' | 'syncConflict' | 'rejected'
    const receipts = new Set<(operation: string, status: ReceiptStatus) => void>()
    function notify(operation: string, status: ReceiptStatus) {
        for (const listener of receipts) listener(operation, status)
    }
    const conflict = shallowRef<{ item: Outgoing; current: unknown }>()
    let generation = 0
    let retry = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let again = false
    let stopped = false
    let networkBackoff = false
    let onlineDuringRun = false
    function reset() {
        generation++
        clearTimeout(timer)
        retry = 0
        networkBackoff = onlineDuringRun = false
        again = stopped = busy.value = false
        failure.value = ''
        conflict.value = undefined
        lastSuccess.value = 0
    }
    function schedule(delay = 100) {
        if (stopped || !connect() || (retry && timer && delay === 100)) return
        clearTimeout(timer)
        timer = setTimeout(() => {
            timer = undefined
            void run()
        }, delay)
    }
    function reconnect() {
        if (busy.value) {
            // A failed request can settle just after the window receives the online event.
            onlineDuringRun = true
            return
        }
        if (networkBackoff) retry = 0
        return run()
    }
    async function run(manual = false) {
        if (busy.value) {
            again = true
            return
        }
        if (manual) {
            stopped = false
            retry = 0
        }
        if (stopped || (retry && timer) || !connect()) return
        let sending: string | undefined
        const epoch = generation
        networkBackoff = onlineDuringRun = false
        busy.value = true
        clearTimeout(timer)
        timer = undefined
        try {
            const space = await open()
            const api = connect()
            const valid = () =>
                epoch === generation &&
                space === workspace.current.value &&
                space.settings.todos &&
                !space.settings.paused
            if (!api || !valid()) return
            for (let n = 0; n < 100 && valid(); n++) {
                const item = await workspace.run<Outgoing | null>('queue', {}, space)
                if (!valid()) return
                if (!item) {
                    let cursor = await workspace.run<ExchangeCursor>('cursor', { prioritizeActive: true }, space)
                    while (valid()) {
                        const page = await api.pull(cursor)
                        if (!valid()) return
                        const result = await workspace.run<{ changed: boolean; cursor: typeof cursor; retry: boolean }>(
                            'receive',
                            { page, cursor },
                            space,
                        )
                        if (!valid()) return
                        if (result.cursor?.since === 0) workspace.historyIncomplete.value = true
                        if (result.changed) {
                            onPublish?.()
                            workspace.changed.value++
                        }
                        workspace.progress.value++
                        if (result.retry) {
                            again = true
                            return
                        }
                        if (page.next === null && result.cursor?.phase !== 'history') break
                        cursor = result.cursor
                    }
                    if (valid()) {
                        workspace.historyIncomplete.value = !!space.settings.recentOnly
                        lastSuccess.value = Date.now()
                        retry = 0
                        failure.value = ''
                        conflict.value = undefined
                    }
                    return
                }
                if ('conflict' in item) {
                    conflict.value = { item, current: item.conflict }
                    failure.value = t('syncSettings.resolveFirst')
                    return
                }
                sending = item.operation
                const receipt = await api.send(item)
                if (!valid()) return
                if (receipt.operation !== item.operation) throw new Error(t('account.invalidTasks'))
                if (receipt.status === 'conflict') {
                    await workspace.run(
                        'block',
                        { operation: item.operation, revision: item.revision, current: receipt.current },
                        space,
                    )
                    if (!valid()) return
                    notify(item.operation, 'syncConflict')
                    sending = undefined
                    continue
                }
                if (receipt.status !== 'saved') throw new Error(t('account.invalidTasks'))
                await workspace.run(
                    'ack',
                    { operation: item.operation, revision: item.revision, archiveId: receipt.archiveId },
                    space,
                )
                if (!valid()) return
                notify(item.operation, 'synced')
                sending = undefined
                workspace.progress.value++
            }
            if (valid()) again = true
        } catch (cause) {
            if (epoch !== generation) return
            failure.value = cause instanceof Error ? cause.message : t('todos.operationFailed')
            const status = cause instanceof AccountHttpError ? cause.status : 0
            stopped = status >= 400 && status < 500 && status !== 429 && status !== 408
            if (sending) notify(sending, stopped ? 'rejected' : 'syncFailed')
            networkBackoff = cause instanceof AccountNetworkError
            again = networkBackoff && onlineDuringRun
            if (again) retry = 0
            else if (!stopped) schedule(Math.min(300000, (status === 429 ? 60000 : 2000) * 2 ** Math.min(8, retry++)))
        } finally {
            if (epoch === generation) {
                busy.value = false
                if (again && !stopped) {
                    again = false
                    schedule()
                }
            }
        }
    }
    return { receipts, busy, failure, lastSuccess, conflict, run, reconnect, reset, schedule }
}
