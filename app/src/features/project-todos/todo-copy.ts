import { t } from '../../localization'
import { conflictNotice } from './project-todos-sync'

// Keep the existing conflict signal stable; only translate it when rendering.
export function displayTodoError(error: string) {
    return error === conflictNotice ? t('todos.conflict') : error
}
