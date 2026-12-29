import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { calendarKey, type CalendarEntry, type WorkoutOption } from '../../api/calendar'
import { AddWorkoutForm, BreakForm, EditEntryForm, WorkoutPicker } from './CalendarDialogs'

const workout = {
  kind: 'hub' as const, id: 'target', version: 1, name: 'Target',
  durationSeconds: 1800, focus: 'endurance', estimatedTss: 18,
}
const entry: CalendarEntry = {
  id: 'entry', revision: 1, planId: null, planSessionId: null,
  date: '2027-01-05', originalDate: '2027-01-05', status: 'scheduled',
  workout, originalWorkout: workout, isReplacement: false, profileKey: 0, activityId: null,
}
const options: WorkoutOption[] = [
  { ...workout, id: 'with-tss', name: 'Known estimate' },
  { ...workout, id: 'without-tss', name: 'Absolute power', estimatedTss: null },
]

function render(client: QueryClient, selected: CalendarEntry) {
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <WorkoutPicker owner="rider" entry={selected} onChange={() => {}} />
    </QueryClientProvider>,
  )
}

it('shows ranked suggestions and available TSS with a way to broaden the search', () => {
  const client = new QueryClient()
  client.setQueryData([...calendarKey('rider'), 'replacements', entry.id, entry.revision], options)
  const html = render(client, entry)
  expect(html).toContain('Endurance suggestions')
  expect(html).toContain('Search all workouts')
  expect(html.match(/est\. TSS/g)).toHaveLength(1)
  expect(html).toContain('18 est. TSS')
  expect(html.indexOf('Known estimate')).toBeLessThan(html.indexOf('Absolute power'))
})

it('opens the broader workout search for an entry without a focus', () => {
  const client = new QueryClient()
  client.setQueryData([...calendarKey('rider'), 'workouts', ''], [
    { ...options[0], name: 'Recovery workout', focus: 'recovery' },
  ])
  const html = render(client, { ...entry, workout: { ...workout, focus: null } })
  expect(html).toContain('Find a workout')
  expect(html).toContain('Recovery workout')
  expect(html).not.toContain('Endurance suggestions')
})

it('puts Cancel before the main action in every calendar form', () => {
  const forms = {
    'Add workout': <AddWorkoutForm owner="rider" defaultDate="2027-01-05" onDone={() => {}} onCancel={() => {}} />,
    'Preview break': <BreakForm owner="rider" defaultDate="2027-01-05" onDone={() => {}} onCancel={() => {}}
      plans={[]} />,
    ...Object.fromEntries(([['Move workout', 'move'], ['Swap workouts', 'swap'], ['Save replacement', 'replace'],
      ['Remove workout', 'remove']] as const).map(([label, action]) => [label,
      <EditEntryForm key={action} owner="rider" entry={entry} initialAction={action} onDone={() => {}} onCancel={() => {}} />])),
  }
  for (const [label, form] of Object.entries(forms)) {
    const html = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>{form}</QueryClientProvider>)
    expect(html.match(/>Cancel</g), label).toHaveLength(1)
    expect(html).toMatch(new RegExp(`>Cancel</button><button[^>]*>\\s*${label}</button>`))
  }
})
