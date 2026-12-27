import { computed } from 'vue'
import { activeLocale, t } from '../../localization'
import type { ActivityMark, DocumentNode, DotDistributionPoint } from '../../ui'

// Catalog fixtures stay local to the component gallery, never the workspace.
export const sampleDocuments = computed<readonly DocumentNode[]>(() => [
    {
        id: 'workspace',
        label: t('components.demo.personalFiles'),
        children: [
            {
                id: 'notes',
                label: t('components.demo.notesFolder'),
                kind: 'folder',
                count: 3,
                children: [
                    { id: 'reading', label: t('components.demo.reading'), kind: 'document' },
                    { id: 'ideas', label: t('components.demo.ideas'), kind: 'document' },
                    { id: 'long-title', label: t('components.demo.longDocumentTitle'), kind: 'document' },
                ],
            },
            { id: 'references', label: t('components.demo.references'), kind: 'document' },
            { id: 'archive', label: t('components.demo.archivedFolder'), kind: 'folder' },
        ],
    },
])

const actualRuns = [1, 2, 1, 1, 1, 9, 6, 2, 1, 1, 2, 3, 2, 2, 3, 4, 5, 7, 9, 12, 14, 11, 8, 0]
const plannedRuns: Record<number, number> = {
    22: 4,
    23: 9,
    24: 1,
    26: 1,
    27: 3,
    28: 1,
    30: 1,
    32: 1,
    34: 4,
    35: 1,
    36: 5,
    37: 1,
    39: 1,
    41: 1,
    42: 1,
    44: 3,
    45: 1,
    47: 1,
}
export const sampleCurrentTime = '11:02'
export const sampleEventId = '19'
export const sampleDotPoints = computed<readonly DotDistributionPoint[]>(() =>
    Array.from({ length: 49 }, (_, index) => {
        const hour = String(Math.floor(index / 2)).padStart(2, '0')
        return {
            id: String(index),
            label: `${hour}:${index % 2 ? '30' : '00'}`,
            tickLabel: index % 6 === 0 ? hour : '',
            actual: index === 8 ? null : (actualRuns[index] ?? 0),
            planned: plannedRuns[index] ?? 0,
            current: index === 22,
            event: String(index) === sampleEventId ? t('components.chart.reviewEvent') : undefined,
        }
    }),
)

export function sampleActivity(runs: string): ActivityMark[] {
    return Array.from(runs, (run, index) => ({
        id: String(index),
        label:
            run === '1'
                ? t('components.chart.normal')
                : run === '0'
                  ? t('components.chart.issue')
                  : t('components.chart.missing'),
        state: run === '1' ? 'normal' : run === '0' ? 'issue' : 'missing',
    }))
}

export const chartLabels = computed(() => ({
    categoryLabel: t('components.chart.period'),
    actualLabel: t('components.chart.actual'),
    plannedLabel: t('components.chart.planned'),
    currentLabel: t('components.chart.current'),
    eventLabel: t('components.chart.event'),
    missingLabel: t('components.chart.missing'),
    dataLabel: t('components.chart.data'),
    emptyLabel: t('components.chart.empty'),
    currentMarker: t('components.chart.currentMarker', { time: sampleCurrentTime }),
}))

export const dotChartLabels = computed(() => ({ ...chartLabels.value, scaleLabel }))

function scaleLabel(count: number) {
    return count === 1 ? t('components.chart.scaleOne') : t('components.chart.scaleMultiple', { count })
}

export const sampleWeekdays = computed(() => {
    // 7 December 2026 was a Monday, the start of the example week.
    const format = new Intl.DateTimeFormat(activeLocale.value, { weekday: 'short', timeZone: 'UTC' })
    return Array.from({ length: 7 }, (_, index) => format.format(Date.UTC(2026, 11, 7 + index)))
})
