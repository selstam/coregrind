import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { AbandonPlanDialog } from './PlanComponents'

it('offers a single way out of the abandon dialog besides confirming', () => {
  const html = renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <AbandonPlanDialog owner="rider" onClose={() => {}} onDone={() => {}} plan={{
        id: 'activation', hubPlanId: 'plan', hubPlanVersion: 1, name: 'Base Builder', startDate: '2026-12-14',
        endDate: '2027-01-24', weekCount: 6, currentWeek: 1, weekFocus: null, weekNote: null, sessionCount: 18,
        completedSessionCount: 2, remainingSessionCount: 16, weekDayDurationSeconds: [0, 0, 0, 0, 0, 0, 0], next: null,
      }} />
    </QueryClientProvider>,
  )
  expect(html).toContain('Keep plan')
  expect(html).not.toContain('>Close<')
})
