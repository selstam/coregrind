import type { MouseEventHandler } from 'react'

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
  if (!filtered) {
    return (
      <p className="studio-panel">
        {community
          ? 'No community workouts have been published yet.'
          : 'Your workout library is empty.'}
      </p>
    )
  }

  return (
    <div className="workout-browse-empty" role="status">
      <p>No workouts match your filters.</p>
      <button
        className="secondary-button"
        type="button"
        onClick={onReset}
      >
        Reset filters
      </button>
    </div>
  )
}
