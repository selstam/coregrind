const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

export function accountInitials(name: string): string {
  const [first, ...rest] = name.trim().split(/\s+/u)
  const last = rest.at(-1)
  return (last ? [first, last] : [first])
    .map(
      (word) =>
        graphemes.segment(word)[Symbol.iterator]().next().value?.segment ?? '',
    )
    .join('')
    .toUpperCase()
}

export function accountAvatarPath(value: unknown): string | undefined {
  // Profile images come from the app origin. Reject external and ambiguous URLs.
  return typeof value === 'string' && /^\/(?!\/)[^\\\s]+$/u.test(value)
    ? value
    : undefined
}
