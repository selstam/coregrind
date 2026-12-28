import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { calendarKey, type CalendarSubscription } from '../../api/calendar'
import { CalendarSubscriptionDialog } from './CalendarDialogs'

it.each([
  [{ enabled: false, url: null }, 'Enable subscription'],
  [{ enabled: true, url: 'https://coregrind.example/api/v1/training-calendar/subscriptions/feed/secret' }, 'Regenerate URL'],
] satisfies [CalendarSubscription, string][])('shows subscription state and controls', (subscription, action) => {
  const owner = 'rider'
  const client = new QueryClient()
  client.setQueryData([...calendarKey(owner), 'subscription'], subscription)
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <CalendarSubscriptionDialog owner={owner} onClose={() => undefined} />
    </QueryClientProvider>,
  )
  expect(html).toContain('Keep your training schedule in sync.')
  expect(html).toContain('aria-label="Close"')
  expect(html).toContain(subscription.enabled ? '>Active</span>' : '>Off</span>')
  expect(html).toContain(action)
  expect(html).toContain('Anyone with the URL can view your training calendar.')
  expect(html).toContain('Good to know')
  // Instructions need a URL to paste, so they appear only when there is one.
  for (const app of ['Google Calendar', 'Microsoft Outlook', 'Apple Calendar']) {
    expect(html.includes(`${app}<svg`)).toBe(subscription.enabled)
  }
  expect(html.includes('href="https://calendar.google.com/"')).toBe(subscription.enabled)
  if (subscription.url) expect(html).toContain(subscription.url)
})
