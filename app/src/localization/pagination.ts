import { computed } from 'vue'
import { t } from './index'

function pageLabel(page: number, total?: number) {
    return total === undefined ? t('common.pageNumber', { page }) : t('common.pageTotal', { page, total })
}

export const paginationLabels = computed(() => ({
    previousLabel: t('common.pagePrevious'),
    nextLabel: t('common.pageNext'),
    pageLabel,
}))
