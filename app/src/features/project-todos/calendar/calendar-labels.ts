import { t } from '../../../localization'
import { offsetDay } from './calendar-model'

// Hong Kong Observatory Gregorian–Lunar conversion tables (UTC+8).
// https://www.hko.gov.hk/en/gts/time/calendar/text/files/T2026e.txt (replace year for other tables)
const termIds = [
    'minorCold',
    'majorCold',
    'startOfSpring',
    'rainWater',
    'awakening',
    'springEquinox',
    'clearAndBright',
    'grainRain',
    'startOfSummer',
    'grainBuds',
    'grainInEar',
    'summerSolstice',
    'minorHeat',
    'majorHeat',
    'startOfAutumn',
    'endOfHeat',
    'whiteDew',
    'autumnEquinox',
    'coldDew',
    'frostDescent',
    'startOfWinter',
    'minorSnow',
    'majorSnow',
    'winterSolstice',
] as const
type SolarTerm = (typeof termIds)[number]
const termDates: Readonly<Record<string, string>> = {
    2025: '01-05 01-20 02-03 02-18 03-05 03-20 04-04 04-20 05-05 05-21 06-05 06-21 07-07 07-22 08-07 08-23 09-07 09-23 10-08 10-23 11-07 11-22 12-07 12-21',
    2026: '01-05 01-20 02-04 02-18 03-05 03-20 04-05 04-20 05-05 05-21 06-05 06-21 07-07 07-23 08-07 08-23 09-07 09-23 10-08 10-23 11-07 11-22 12-07 12-22',
    2027: '01-05 01-20 02-04 02-19 03-06 03-21 04-05 04-20 05-06 05-21 06-06 06-21 07-07 07-23 08-08 08-23 09-08 09-23 10-08 10-23 11-07 11-22 12-07 12-22',
    2028: '01-06 01-20 02-04 02-19 03-05 03-20 04-04 04-19 05-05 05-20 06-05 06-21 07-06 07-22 08-07 08-22 09-07 09-22 10-08 10-23 11-07 11-22 12-06 12-21',
}
const solarTerms = new Map<string, SolarTerm>(
    Object.entries(termDates).flatMap(([year, dates]) =>
        dates.split(' ').map((date, index) => [`${year}-${date}`, termIds[index]] as const),
    ),
)

type Holiday = {
    id:
        | 'newYear'
        | 'springFestival'
        | 'qingming'
        | 'labourDay'
        | 'dragonBoat'
        | 'midAutumn'
        | 'nationalDay'
        | 'nationalAndMidAutumn'
    kind: 'off' | 'work'
}
const holidays = new Map<string, Holiday>()

// 2025: https://www2.xinhuanet.com/politics/20241112/46dcf0de740844dd824ff54b5be5af2e/c.html
// 2026: https://www.beijing.gov.cn/zhengce/zhengcefagui/202511/t20251104_4258873.html
// 2027: https://chinajob.mohrss.gov.cn/h5/c/2026-11-09/635850.shtml
// Only use published arrangements: weekends are not inferred to be public holidays.
const arrangements: { id: Holiday['id']; start: string; end: string; work: string[] }[] = [
    { id: 'newYear', start: '2025-01-01', end: '2025-01-01', work: [] },
    { id: 'springFestival', start: '2025-01-28', end: '2025-02-04', work: ['2025-01-26', '2025-02-08'] },
    { id: 'qingming', start: '2025-04-04', end: '2025-04-06', work: [] },
    { id: 'labourDay', start: '2025-05-01', end: '2025-05-05', work: ['2025-04-27'] },
    { id: 'dragonBoat', start: '2025-05-31', end: '2025-06-02', work: [] },
    { id: 'nationalAndMidAutumn', start: '2025-10-01', end: '2025-10-08', work: ['2025-09-28', '2025-10-11'] },
    { id: 'newYear', start: '2026-01-01', end: '2026-01-03', work: ['2026-01-04'] },
    { id: 'springFestival', start: '2026-02-15', end: '2026-02-23', work: ['2026-02-14', '2026-02-28'] },
    { id: 'qingming', start: '2026-04-04', end: '2026-04-06', work: [] },
    { id: 'labourDay', start: '2026-05-01', end: '2026-05-05', work: ['2026-05-09'] },
    { id: 'dragonBoat', start: '2026-06-19', end: '2026-06-21', work: [] },
    { id: 'midAutumn', start: '2026-09-25', end: '2026-09-27', work: [] },
    { id: 'nationalDay', start: '2026-10-01', end: '2026-10-07', work: ['2026-09-20', '2026-10-10'] },
    { id: 'newYear', start: '2027-01-01', end: '2027-01-03', work: [] },
    { id: 'springFestival', start: '2027-02-05', end: '2027-02-13', work: ['2027-01-31', '2027-02-14'] },
    { id: 'qingming', start: '2027-04-03', end: '2027-04-05', work: [] },
    { id: 'labourDay', start: '2027-05-01', end: '2027-05-05', work: ['2027-05-08'] },
    { id: 'dragonBoat', start: '2027-06-09', end: '2027-06-09', work: [] },
    { id: 'midAutumn', start: '2027-09-15', end: '2027-09-15', work: [] },
    { id: 'nationalDay', start: '2027-10-01', end: '2027-10-07', work: ['2027-09-26', '2027-10-09'] },
]
for (const { id, start, end, work } of arrangements) {
    for (let date = start; date <= end; date = offsetDay(date, 1)) holidays.set(date, { id, kind: 'off' })
    for (const date of work) holidays.set(date, { id, kind: 'work' })
}

export function calendarLabels(date: string) {
    const holiday = holidays.get(date)
    const term = solarTerms.get(date)
    return {
        holiday: holiday && { name: t(`calendar.holiday.${holiday.id}`), kind: holiday.kind },
        term: term === 'clearAndBright' && holiday?.id === 'qingming' ? undefined : term && t(`calendar.term.${term}`),
    }
}
