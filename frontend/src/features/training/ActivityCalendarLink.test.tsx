import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { expect, it } from 'vitest'
import { activityKey, type ActivityCalendarStatus } from '../../api/activities'
import { ActivityCalendarLink } from './ActivityCalendarLink'

it('offers a choice without preselecting a workout when the match is ambiguous', () => {
  const client = new QueryClient()
  client.setQueryData<ActivityCalendarStatus>([...activityKey, 'rider', 'ride', 'calendar-link'], {
    state: 'choice',
    localStartDate: '2027-01-05',
    entry: null,
    candidates: [
      { id: 'one', revision: 1, name: 'Endurance', date: '2027-01-05', planName: 'Base plan' },
      { id: 'two', revision: 2, name: 'Endurance', date: '2027-01-05', planName: null },
    ],
  })
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter><ActivityCalendarLink owner="rider" id="ride" /></MemoryRouter>
    </QueryClientProvider>,
  )
  expect(html).toContain('selected="">Choose a workout')
  expect(html).toContain('Endurance · Base plan')
  expect(html).toContain('Endurance · Own workout')
  expect(html).toContain('disabled="">Link activity')
  expect(html).toContain('Leave unplanned')
})

it('asks before marking a matching early-finished activity complete', () => {
  const client = new QueryClient()
  client.setQueryData<ActivityCalendarStatus>([...activityKey, 'rider', 'ride', 'calendar-link'], {
    state: 'confirm',
    localStartDate: '2027-01-05',
    entry: null,
    candidates: [
      { id: 'one', revision: 1, name: 'Endurance', date: '2027-01-05', planName: 'Base plan' },
    ],
  })
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter><ActivityCalendarLink owner="rider" id="ride" /></MemoryRouter>
    </QueryClientProvider>,
  )
  expect(html).toContain('Do you want to complete today&#x27;s planned workout?')
  expect(html).toContain('Yes, complete it')
  expect(html).toContain('No, leave it unplanned')
})

it('shows nothing for an unplanned activity', () => {
  const client = new QueryClient()
  client.setQueryData<ActivityCalendarStatus>([...activityKey, 'rider', 'ride', 'calendar-link'], {
    state: 'unplanned',
    localStartDate: '2027-01-05',
    entry: null,
    candidates: [],
  })
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter><ActivityCalendarLink owner="rider" id="ride" /></MemoryRouter>
    </QueryClientProvider>,
  )
  expect(html).toBe('')
})
