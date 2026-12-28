const communityPath = /^\/library\/community\/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu
const friendRequestPath = /^\/social\/requests\/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu
const entryQuery = /^\?entry=([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/iu
const calendarPath = /^\/calendar\?entry=([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/iu
const ridePath = /^\/rides\/([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/iu
const performancePaths = new Set(['/performance', '/performance/fitness', '/performance/power-profile'])

export function communityReturn(value: unknown, search = ''): string | undefined {
  if (typeof value !== 'string') return undefined
  if (communityPath.test(value)) return value
  if (friendRequestPath.test(value)) return value
  if (search === '' && ridePath.test(value)) return value
  if (search === '' && performancePaths.has(value)) return value
  const savedCalendarPath = calendarPath.exec(value)
  if (savedCalendarPath) return `/calendar?entry=${savedCalendarPath[1]}`
  const match = value === '/calendar' ? entryQuery.exec(search) : null
  return match ? `/calendar?entry=${match[1]}` : undefined
}
