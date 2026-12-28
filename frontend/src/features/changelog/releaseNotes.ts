const categories = ['New features', 'Improvements', 'Bug fixes'] as const
type Category = (typeof categories)[number]

export interface ReleaseNotes {
  title: string
  date?: { label: 'Released' | 'Prepared'; value: string }
  groups: { title: Category; items: { text: string; commits: string[] }[] }[]
}

/** Read the rider-facing lists under numbered releases, in changelog order. */
export function readReleaseNotes(markdown: string): ReleaseNotes[] {
  const releases: ReleaseNotes[] = []
  let release: ReleaseNotes | undefined
  let group: ReleaseNotes['groups'][number] | undefined

  for (const line of markdown.split(/\r?\n/)) {
    if (line.startsWith('## ')) {
      const title = line.slice(3).trim()
      release = /^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?(?:\s|$)/.test(title)
        ? { title, groups: [] }
        : undefined
      group = undefined
      if (release) releases.push(release)
    } else if (line.startsWith('### ')) {
      const heading = line.slice(4).trim()
      const title = categories.find((category) => category === heading)
      group = release && title ? { title, items: [] } : undefined
      if (release && group) release.groups.push(group)
    } else if (release && !group) {
      const date = /^(Released|Prepared): (\d{4}-\d{2}-\d{2})$/.exec(line)
      if (date) {
        const value = new Date(date[2])
        if (
          !Number.isNaN(value.getTime()) &&
          value.toISOString().startsWith(`${date[2]}T`)
        ) {
          release.date = {
            label: date[1] === 'Released' ? 'Released' : 'Prepared',
            value: date[2],
          }
        }
      }
    } else if (group && line.startsWith('- ')) {
      const item = /^((?:`[a-f\d]{7,40}`\s+)*)(.+)$/i.exec(
        line.slice(2).trim(),
      )
      if (item) {
        group.items.push({
          text: item[2],
          commits: Array.from(
            item[1].matchAll(/`([a-f\d]+)`/gi),
            (match) => match[1],
          ),
        })
      }
    }
  }

  return releases
    .map((release) => ({
      ...release,
      groups: release.groups.filter((group) => group.items.length),
    }))
    .filter((release) => release.groups.length)
}
