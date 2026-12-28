import type { ServerActivitySummary } from '../../api/activities'

export type ListedActivity = ServerActivitySummary & { synced: boolean }

export function groupActivitiesByDay(
  activities: readonly ListedActivity[],
  timeZone: string,
  locale: string,
  now = new Date(),
) {
  const dayKey = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  const dateLabel = new Intl.DateTimeFormat(locale, {
    timeZone,
    day: 'numeric',
    month: 'short',
  })
  const today = dayKey.format(now)
  const year = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric' })
  const currentYear = year.format(now)
  const previousYearLabel = new Intl.DateTimeFormat(locale, {
    timeZone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
  const groups = new Map<
    string,
    { key: string; label: string; items: ListedActivity[] }
  >()
  for (const activity of activities) {
    const date = new Date(activity.endedAtUtc)
    const key = dayKey.format(date)
    const group = groups.get(key)
    if (group) group.items.push(activity)
    else {
      const label = (
        year.format(date) === currentYear ? dateLabel : previousYearLabel
      ).format(date)
      groups.set(key, {
        key,
        label: key === today ? `Today · ${label}` : label,
        items: [activity],
      })
    }
  }
  return [...groups.values()]
}
