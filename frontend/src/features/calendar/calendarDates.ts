const dayMs = 86_400_000
const iso = (date: Date) => date.toISOString().slice(0, 10)
const utcDate = (date: string) => new Date(date + 'T00:00:00Z')

export function calendarToday(timeZone: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now)
  return ['year', 'month', 'day'].map((type) => parts.find((part) => part.type === type)?.value).join('-')
}

export function addCalendarDays(date: string, days: number): string {
  return iso(new Date(utcDate(date).getTime() + days * dayMs))
}

export function mondayOf(date: string): string {
  const parsed = readDate(date)
  return parsed ? addCalendarDays(date, -((parsed.getUTCDay() + 6) % 7)) : ''
}

function readDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return null
  const date = utcDate(value)
  return Number.isFinite(date.getTime()) && iso(date) === value ? date : null
}

export function isCalendarMonday(value: string) {
  const date = readDate(value)
  return date?.getUTCDay() === 1 && new Date(date.getTime() + 6 * dayMs).getUTCFullYear() <= 9999
}

export function planWeekIndex(startDate: string, week: string) {
  return (utcDate(week).getTime() - utcDate(startDate).getTime()) / (7 * dayMs)
}

export function displayDate(date: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat(undefined, { ...options, timeZone: 'UTC' }).format(utcDate(date))
}
