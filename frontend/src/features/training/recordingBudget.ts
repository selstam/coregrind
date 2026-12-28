import type { Compilation } from '@coregrind/workout-core'

/** The most characters one journal entry takes, with every optional field but its keys. */
const journalEntryCharacters =
  JSON.stringify({
    type: 'intensity',
    activeSeconds: 604800.0000000001,
    atUtc: '2026-12-21T12:00:00.000Z',
    occurrenceKey: '',
    promptKey: '',
    intensityPercent: 150,
    pauseReason: 'autoPause',
  }).length + 1

/**
 * An upper bound of the JSON characters the rest of the plan can still add to a recording's
 * journal and prompt history (R1-2): each remaining interval adds at most an interval, an ERG
 * and an FTP-test intensity entry, and each undelivered prompt adds an entry and its key.
 */
export function plannedJournalCharacters(
  session: {
    activeSeconds: number
    plan: Compilation | null
    messages: readonly {
      key: string
      occurrenceKey: string
      offsetSeconds: number
    }[]
  },
  deliveredPromptKeys: readonly string[],
) {
  let characters = 0
  for (const occurrence of session.plan?.occurrences ?? [])
    if (occurrence.offsetSeconds >= session.activeSeconds)
      characters += 3 * (journalEntryCharacters + occurrence.key.length)
  const delivered = new Set(deliveredPromptKeys)
  for (const prompt of session.messages)
    if (
      prompt.offsetSeconds >= session.activeSeconds &&
      !delivered.has(prompt.key)
    )
      characters +=
        journalEntryCharacters +
        prompt.occurrenceKey.length +
        2 * prompt.key.length +
        3
  return characters
}
