import type { MouseEventHandler } from 'react'
import { Button, ButtonLink } from '../../components/Button'
import { StateMessage } from '../../components/StateMessage'

export function resetWorkoutBrowseFilters(
  search: URLSearchParams,
  prefix: 'm' | 'c',
): URLSearchParams {
  const next = new URLSearchParams(search)
  for (const key of ['q', 'tag', 'duration', 'offset']) {
    next.delete(`${prefix}${key}`)
    if (prefix === 'm') next.delete(key)
  }
  next.set('tab', prefix === 'm' ? 'mine' : 'community')
  return next
}

export function WorkoutBrowseEmpty({
  filtered,
  community,
  onReset,
}: {
  filtered: boolean
  community: boolean
  onReset: MouseEventHandler<HTMLButtonElement>
}) {
  if (filtered)
    return (
      <StateMessage
        kind="empty"
        title="No workouts match your filters"
        message="Change or reset the search and filters to see more workouts."
        action={
          <Button variant="secondary" type="button" onClick={onReset}>
            Reset filters
          </Button>
        }
      />
    )
  if (community)
    return (
      <StateMessage
        kind="empty"
        title="No community workouts yet"
        message="Workouts that riders publish appear here."
      />
    )
  return (
    <StateMessage
      kind="empty"
      title="Your workout library is empty"
      message="Create a workout to get started."
      action={
        <ButtonLink variant="primary" to="/library/new">
          Create workout
        </ButtonLink>
      }
    />
  )
}
