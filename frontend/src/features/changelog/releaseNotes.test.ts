import { expect, it } from 'vitest'
import { readReleaseNotes } from './releaseNotes'

it('keeps published rider notes in newest-first changelog order', () => {
  const markdown = [
    '# Changelog',
    '## Unreleased',
    '### New features',
    '- A future feature',
    '## 1.1.0 — Next release',
    'Released: 2026-12-19',
    '### Bug fixes',
    '- `a11ce01` Fixed the trainer connection',
    '### Release details',
    '- Apply the database migration',
    '## 1.0.0-rc.2 — Earlier release',
    'Prepared: 2026-12-06',
    '### New features',
    '- `decade1` `decade2` Added workouts',
    '### Improvements',
    '- Faster library search',
  ].join('\r\n')

  expect(readReleaseNotes(markdown)).toEqual([
    {
      title: '1.1.0 — Next release',
      date: { label: 'Released', value: '2026-12-19' },
      groups: [{
        title: 'Bug fixes',
        items: [{ text: 'Fixed the trainer connection', commits: ['a11ce01'] }],
      }],
    },
    {
      title: '1.0.0-rc.2 — Earlier release',
      date: { label: 'Prepared', value: '2026-12-06' },
      groups: [
        { title: 'New features', items: [{ text: 'Added workouts', commits: ['decade1', 'decade2'] }] },
        { title: 'Improvements', items: [{ text: 'Faster library search', commits: [] }] },
      ],
    },
  ])
})

it('omits invalid release dates', () => {
  const [release] = readReleaseNotes(
    '## 1.0.0\nReleased: 2026-02-31\n### Improvements\n- Updated the workout chart',
  )

  expect(release.date).toBeUndefined()
})

it('omits empty groups and releases with only operational details', () => {
  expect(readReleaseNotes([
    '## 1.0.0',
    '### New features',
    '### Release details',
    '- Build identifier',
  ].join('\n'))).toEqual([])
})
