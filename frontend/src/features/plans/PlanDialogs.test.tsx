import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { AbandonPlanDialog } from './PlanComponents'

function render(completedSessionCount: number) {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <AbandonPlanDialog owner="rider" onClose={() => {}} onDone={() => {}} plan={{
        id: 'activation', hubPlanId: 'plan', hubPlanVersion: 1, name: 'Base Builder', startDate: '2026-12-14',
        endDate: '2027-01-24', weekCount: 6, currentWeek: 1, weekFocus: null, weekNote: null, sessionCount: 18,
        completedSessionCount, remainingSessionCount: 18 - completedSessionCount, weekDayDurationSeconds: [0, 0, 0, 0, 0, 0, 0], next: null,
      }} />
    </QueryClientProvider>,
  )
}

it('names the safe choice in the abandon dialog and has no second Close button with text', () => {
  const html = render(2)
  expect(html).toContain('Keep plan')
  expect(html).not.toContain('>Close<')
})

it('mentions completed sessions only when there are some', () => {
  expect(render(2)).toContain('removed from your calendar, including the 2 you have completed. Workouts')
  expect(render(0)).toContain('removed from your calendar. Workouts')
})
