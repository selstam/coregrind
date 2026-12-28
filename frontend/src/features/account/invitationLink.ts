export function invitationLink(origin: string, code: string): string {
  const url = new URL('/register', origin)
  url.hash = new URLSearchParams({ invitation: code }).toString()
  return url.href
}

export function invitationFromHash(hash: string): string | undefined {
  return new URLSearchParams(hash.slice(1)).get('invitation') ?? undefined
}
