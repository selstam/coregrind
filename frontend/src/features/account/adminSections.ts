export const adminSections = [
  { slug: 'users', title: 'Users' },
  { slug: 'invitations', title: 'Invitations' },
  { slug: 'email', title: 'Email' },
  { slug: 'instance', title: 'Instance' },
  { slug: 'hub', title: 'Hub' },
] as const

export function findAdminSection(slug: string | undefined) {
  const normalized = slug?.toLowerCase()
  return adminSections.find((section) => section.slug === normalized)
}

export function isAdminPath(pathname: string) {
  if (/^\/admin\/users\/[^/]+\/?$/i.test(pathname)) return true
  const match = /^\/admin(?:\/([^/]+))?\/?$/i.exec(pathname)
  return Boolean(match && (!match[1] || findAdminSection(match[1])))
}
