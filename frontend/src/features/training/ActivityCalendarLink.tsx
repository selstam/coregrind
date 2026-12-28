import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import {
  activityKey,
  chooseActivityCalendarLink,
  fetchActivityCalendarLink,
  type ActivityCalendarEntry,
} from '../../api/activities'
import { calendarKey } from '../../api/calendar'
import { displayDate, mondayOf } from '../calendar/calendarDates'
import { scheduleName } from '../calendar/scheduleName'

export function ActivityCalendarLink({ owner, id }: { owner: string; id: string }) {
  const client = useQueryClient()
  const queryKey = [...activityKey, owner, id, 'calendar-link']
  const status = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchActivityCalendarLink(owner, id, signal),
    refetchInterval: (query) => query.state.data?.state === 'pending' ? 5_000 : false,
  })
  const [selection, setSelection] = useState('')
  const choice = useMutation({
    mutationFn: (entry: ActivityCalendarEntry | null) => chooseActivityCalendarLink(owner, id, entry),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: calendarKey(owner) })
    },
    onSettled: () => client.invalidateQueries({ queryKey }),
  })
  const link = status.data
  const selected = link?.candidates.find((entry) => entry.id === selection)
  const linkError = link?.state === 'confirm' || link?.state === 'choice' ? choice.error : undefined

  // Only show the card when the ride completed a calendar workout, needs a choice or the check failed.
  // Unplanned rides and rides still being checked need no card.
  if (!status.error && !link?.entry && link?.state !== 'confirm' && link?.state !== 'choice')
    return null

  return (
    <section className="profile-card" aria-label="Calendar link">
      <h2>Training calendar</h2>
      {status.error && <p role="alert">{status.error.message}</p>}
      {link?.entry && (
        <p>Completed <Link to={`/calendar?week=${mondayOf(link.entry.date)}`}>{scheduleName(link.entry.name)}</Link>.</p>
      )}
      {link?.state === 'confirm' && (
        <form className="account-form" onSubmit={(event) => {
          event.preventDefault()
          if (selected) choice.mutate(selected)
        }}>
          <p>Do you want to complete today's planned workout?</p>
          {link.candidates.length > 1 && (
            <label>
              Planned workout
              <select value={selected?.id ?? ''} disabled={choice.isPending}
                onChange={(event) => { setSelection(event.target.value); choice.reset() }}>
                <option value="">Choose a workout</option>
                {link.candidates.map((entry) => (
                  <option key={entry.id} value={entry.id}>{scheduleName(entry.name)} · {entry.planName ?? 'Own workout'}</option>
                ))}
              </select>
            </label>
          )}
          {link.candidates.length === 1 ? (
            <button type="button" className="primary-button" disabled={choice.isPending}
              onClick={() => choice.mutate(link.candidates[0])}>Yes, complete it</button>
          ) : (
            <button type="submit" className="primary-button" disabled={!selected || choice.isPending}>Yes, complete it</button>
          )}
          <button type="button" className="secondary-button" disabled={choice.isPending}
            onClick={() => choice.mutate(null)}>No, leave it unplanned</button>
        </form>
      )}
      {link?.state === 'choice' && (
        <form className="account-form" onSubmit={(event) => {
          event.preventDefault()
          if (selected) choice.mutate(selected)
        }}>
          {link.candidates.length > 0 ? (
            <>
              <p>Did this activity complete one of your calendar workouts?</p>
              <label>
                Workout{link.localStartDate && ` on ${displayDate(link.localStartDate, { weekday: 'long', month: 'short', day: 'numeric' })}`}
                <select value={selected?.id ?? ''} disabled={choice.isPending}
                  onChange={(event) => { setSelection(event.target.value); choice.reset() }}>
                  <option value="">Choose a workout</option>
                  {link.candidates.map((entry, index) => (
                    <option key={entry.id} value={entry.id}>
                      {index + 1}. {scheduleName(entry.name)} · {entry.planName ?? 'Own workout'}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" className="primary-button" disabled={!selected || choice.isPending}>
                Link activity
              </button>
            </>
          ) : <p>The scheduled workouts for this activity are no longer available.</p>}
          <button type="button" className="secondary-button" disabled={choice.isPending} onClick={() => choice.mutate(null)}>
            Leave unplanned
          </button>
        </form>
      )}
      {linkError && <p role="alert">{linkError.message}</p>}
    </section>
  )
}
