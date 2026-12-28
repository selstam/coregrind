import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import type { WorkoutDocument } from '@coregrind/workout-core'
import { AccountError } from '../../api/account'
import { calendarKey, calendarWeekKey, editCalendarEntry, fetchCalendarEntryDate, fetchCalendarWeek, type CalendarEntry, type CalendarRide } from '../../api/calendar'
import { useSession } from '../account/SessionProvider'
import { useProfile } from '../profile/ProfileProvider'
import { MiniProfile } from '../workouts/WorkoutProfile'
import { workoutFocusLabel } from '../workouts/workoutFocus'
import { AddWorkoutForm, BreakForm, CalendarDialog, CalendarSubscriptionDialog, EditEntryForm } from './CalendarDialogs'
import { SubscriptionIcon } from './SubscriptionIcons'
import { WeekSummary } from './WeekSummary'
import { prepareCalendarWorkout } from './prepareCalendarWorkout'
import { addCalendarDays, calendarToday, displayDate, isCalendarMonday, mondayOf, planWeekIndex } from './calendarDates'
import './calendar.css'
import { scheduleName } from './scheduleName'
import { workoutLibraryPath } from './workoutLink'

type EntryAction = 'move' | 'swap' | 'replace' | 'remove'
type Dialog = 'break' | { add: string } | { edit: string; action: EntryAction; restoreOriginal?: boolean }
type CalendarDrag = { entry: CalendarEntry; pointerId: number; targetDate: string | null }

function EntryCard({ entry, profile, ftp, onEdit, onStart, onStartEarly, onLongPressMove, dragging, starting }: {
  entry: CalendarEntry
  profile: WorkoutDocument | undefined
  ftp: number | null
  onEdit: (action: EntryAction, restoreOriginal?: boolean) => void
  onStart?: () => void
  onStartEarly?: () => void
  onLongPressMove: (entry: CalendarEntry, pointerId: number, x: number, y: number, card: HTMLElement) => void
  dragging: boolean
  starting: boolean
}) {
  const { workout } = entry
  const name = scheduleName(workout.name)
  const navigate = useNavigate()
  // Completed cards open their ride instead; outdoor replacements have no library page.
  const libraryPath = entry.activityId ? null : workoutLibraryPath(workout)
  const originalName = scheduleName(entry.originalWorkout.name)
  const pressTimer = useRef<number | undefined>(undefined)
  const longPressTriggered = useRef(false)
  useEffect(() => () => {
    if (pressTimer.current !== undefined) window.clearTimeout(pressTimer.current)
  }, [])
  const moved = entry.date !== entry.originalDate
  const metricParts = [
    workout.durationSeconds !== null ? `${Math.round(workout.durationSeconds / 60)} min` : null,
    workout.estimatedTss !== null ? `${Math.round(workout.estimatedTss)} TSS` : null,
    workout.intensityFactor != null ? `IF ${workout.intensityFactor.toFixed(2)}` : null,
  ].filter(Boolean)
  const inner = (
    <>
      <header className="calendar-entry__header">
        {entry.status === 'completed' && <span className="calendar-entry__completed" aria-label="Completed" title="Completed">✓</span>}
        <h4>{libraryPath
          ? <Link className="calendar-entry__title-link" to={libraryPath}>{name}</Link>
          : name}</h4>
        {entry.isReplacement && <span className="calendar-entry__badge">Replacement</span>}
        {entry.status === 'scheduled' && <details className="calendar-entry__menu">
          <summary aria-label={`Actions for ${name}`} title="Workout actions"><span aria-hidden="true">⋮</span></summary>
          <div className="calendar-entry__menu-items" role="menu" aria-label={`Actions for ${name}`}>
            <button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); onEdit('move') }}>Move</button>
            <button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); onEdit('swap') }}>Swap</button>
            <button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); onEdit('replace') }}>Replace</button>
            <button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); onEdit('remove') }}>
              {entry.planId ? 'Skip' : 'Remove'}
            </button>
            {entry.isReplacement && <button type="button" role="menuitem" onClick={(event) => {
              event.currentTarget.closest('details')?.removeAttribute('open')
              onEdit('replace', true)
            }}>Restore original</button>}
            {onStartEarly && <button type="button" role="menuitem" disabled={starting} onClick={(event) => {
              event.currentTarget.closest('details')?.removeAttribute('open')
              onStartEarly()
            }} aria-label={`Start ${name} early`}>Start workout</button>}
          </div>
        </details>}
      </header>
      <p className="calendar-entry__metrics">
        {metricParts.map((part) => <span key={part}>{part}</span>)}
      </p>
      {workout.focus && <span className="calendar-entry__focus">{workoutFocusLabel(workout.focus)}</span>}
      {profile && <MiniProfile document={profile} ftp={ftp} />}
      {entry.isReplacement && !moved && <p className="calendar-entry__original">
        Originally {entry.isReplacement ? originalName + ' · ' : ''}
        {displayDate(entry.originalDate, { weekday: 'short', day: 'numeric', month: 'short' })}
      </p>}
      {entry.status === 'skipped' && <span className="calendar-entry__skipped">Skipped</span>}
      {entry.missed && <span className="calendar-entry__missed">Missed</span>}
      {entry.status === 'scheduled' && <div className="calendar-entry__actions">
        {onStart && <button type="button" className="primary-button" onClick={(event) => {
          event.preventDefault()
          onStart()
        }} disabled={starting} aria-label={`Start ${name}`}>Start</button>}
      </div>}
      {moved && <span className="calendar-entry__moved" tabIndex={0}
        title={`Originally ${entry.isReplacement ? `${originalName} · ` : ''}${displayDate(entry.originalDate, {
          weekday: 'short', day: 'numeric', month: 'short',
        })}`}
        aria-label={`Moved. Originally ${entry.isReplacement ? `${originalName}, ` : ''}${displayDate(entry.originalDate, {
          weekday: 'long', month: 'long', day: 'numeric',
        })}`}>
        Moved
      </span>}
    </>
  )
  const classes = 'calendar-entry'
  function onPointerDown(event: PointerEvent<HTMLElement>) {
    if (entry.status !== 'scheduled' || !entry.planId || event.button !== 0 ||
      (event.target instanceof Element && event.target.closest('button, summary, details'))) return
    const { pointerId, clientX, clientY, currentTarget } = event
    longPressTriggered.current = false
    pressTimer.current = window.setTimeout(() => {
      longPressTriggered.current = true
      onLongPressMove(entry, pointerId, clientX, clientY, currentTarget)
      window.setTimeout(() => { longPressTriggered.current = false }, 1000)
    }, event.pointerType === 'touch' ? 450 : 100)
  }
  function clearPressTimer() {
    if (pressTimer.current !== undefined) window.clearTimeout(pressTimer.current)
    pressTimer.current = undefined
  }
  function suppressLongPressClick(event: ReactMouseEvent<HTMLElement>) {
    if (!longPressTriggered.current) return
    event.preventDefault()
    event.stopPropagation()
    longPressTriggered.current = false
  }
  return entry.activityId
    ? <Link id={`calendar-entry-${entry.id}`} className={classes} data-state={entry.status} data-origin={entry.planId ? 'plan' : 'own'}
      to={`/rides/${entry.activityId}`} aria-label={`View ride: ${name}`}>{inner}</Link>
    : <article className={classes} data-state={entry.status} data-origin={entry.planId ? 'plan' : 'own'}
      id={`calendar-entry-${entry.id}`} tabIndex={-1}
      data-movable={entry.status === 'scheduled' && entry.planId ? 'true' : undefined}
      data-dragging={dragging || undefined}
      onPointerDown={onPointerDown} onPointerUp={clearPressTimer} onPointerLeave={clearPressTimer}
      onPointerCancel={clearPressTimer} onClickCapture={suppressLongPressClick}
      data-linked={libraryPath ? 'true' : undefined}
      onClick={(event) => {
        // The whole card opens the workout; its controls and the title link keep their own behaviour.
        if (!libraryPath || event.defaultPrevented || (event.target instanceof Element &&
          event.target.closest('a, button, summary, details, input, select, label'))) return
        navigate(libraryPath)
      }}
      onContextMenu={(event) => { if (longPressTriggered.current) event.preventDefault() }}>{inner}</article>
}

function RideCard({ ride }: { ride: CalendarRide }) {
  const imported = ride.origin === 'fitImport'
  const metricParts = [
    `${Math.round(ride.durationSeconds / 60)} min`,
    ride.tss !== null ? `${Math.round(ride.tss)} TSS` : null,
  ].filter(Boolean)
  return <Link className="calendar-entry" data-state="completed" data-origin="ride" to={`/rides/${ride.id}`}
    aria-label={`View ride: ${ride.name}`}>
    <header className="calendar-entry__header">
      <span className="calendar-entry__completed" aria-label="Completed" title="Completed">✓</span>
      <h4>{ride.name}</h4>
    </header>
    <p className="calendar-entry__metrics">
      {metricParts.map((part) => <span key={part}>{part}</span>)}
    </p>
    <span className="calendar-entry__badge">{imported ? 'Imported ride' : 'Unplanned ride'}</span>
  </Link>
}

export function CalendarPage() {
  const owner = useSession().session!.id
  const { profile } = useProfile()
  const today = calendarToday(profile.values.timeZone)
  const [params, setParams] = useSearchParams()
  const entryParameter = params.get('entry')
  const entryLink = useQuery({
    queryKey: [...calendarKey(owner), 'entry-link', entryParameter],
    queryFn: ({ signal }) => fetchCalendarEntryDate(entryParameter!, signal),
    enabled: Boolean(entryParameter), retry: false, gcTime: 0,
  })
  const requested = params.get('week') ?? (entryLink.data ? mondayOf(entryLink.data.date) : '')
  const week = isCalendarMonday(requested) ? requested : mondayOf(today)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [notice, setNotice] = useState('')
  const [starting, setStarting] = useState(false)
  const [dragging, setDragging] = useState<CalendarDrag | null>(null)
  const draggingRef = useRef<CalendarDrag | null>(null)
  const dragGhostRef = useRef<HTMLElement | null>(null)
  const [startError, setStartError] = useState('')
  const [subscriptionOpen, setSubscriptionOpen] = useState(false)
  const [focusEntry, setFocusEntry] = useState<string | null>(null)
  const navigateTo = useNavigate()
  const client = useQueryClient()
  useEffect(() => {
    if (entryLink.data && entryParameter) {
      setFocusEntry(entryLink.data.id)
      setParams({ week: mondayOf(entryLink.data.date) }, { replace: true })
    } else if (entryLink.error && entryParameter) {
      setNotice(entryLink.error instanceof AccountError && entryLink.error.status === 404
        ? 'This workout is no longer in your calendar.' : entryLink.error.message)
      setParams({}, { replace: true })
    }
  }, [entryLink.data, entryLink.error, entryParameter, setParams])
  useEffect(() => { draggingRef.current = dragging }, [dragging])
  useEffect(() => {
    const refresh = () => { void client.invalidateQueries({ queryKey: calendarKey(owner) }) }
    window.addEventListener('coregrind:activity-sync-changed', refresh)
    return () => window.removeEventListener('coregrind:activity-sync-changed', refresh)
  }, [client, owner])
  const calendar = useQuery({
    queryKey: calendarWeekKey(owner, week),
    queryFn: ({ signal }) => fetchCalendarWeek(week, signal),
    staleTime: 0,
  })
  useEffect(() => {
    if (!focusEntry || !calendar.data?.entries.some((entry) => entry.id === focusEntry)) return
    const element = document.getElementById(`calendar-entry-${focusEntry}`)
    if (!element) return
    element.scrollIntoView?.({ block: 'center' })
    element.focus()
    setFocusEntry(null)
  }, [focusEntry, calendar.data])
  const activePlans = calendar.data?.plans ?? []
  const visiblePlans = activePlans.filter((plan) => calendar.data?.entries.some((entry) => entry.planId === plan.id) ||
    calendar.data?.originalPlanWeeks.some((item) => item.planId === plan.id))
  const days = Array.from({ length: 7 }, (_, index) => addCalendarDays(week, index))
  const weekTitle = `${displayDate(week, { day: 'numeric', month: 'short' })} – ${
    displayDate(days[6]!, { day: 'numeric', month: 'short', year: 'numeric' })
  }`
  const editing = dialog && typeof dialog === 'object' && 'edit' in dialog
    ? calendar.data?.entries.find((entry) => entry.id === dialog.edit)
    : undefined
  const editDialog = dialog && typeof dialog === 'object' && 'edit' in dialog ? dialog : undefined

  const activePointerId = dragging?.pointerId
  useEffect(() => {
    if (activePointerId === undefined) return
    function dateAtPoint(x: number, y: number) {
      return document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-calendar-date]')?.dataset.calendarDate ?? null
    }
    function pointerMove(event: globalThis.PointerEvent) {
      const current = draggingRef.current
      if (!current || event.pointerId !== current.pointerId) return
      event.preventDefault()
      const targetDate = dateAtPoint(event.clientX, event.clientY)
      if (dragGhostRef.current) {
        dragGhostRef.current.style.left = `${event.clientX}px`
        dragGhostRef.current.style.top = `${event.clientY}px`
      }
      setDragging((value) => value?.pointerId === event.pointerId ? { ...value, targetDate } : value)
    }
    async function pointerUp(event: globalThis.PointerEvent) {
      const current = draggingRef.current
      if (!current || event.pointerId !== current.pointerId) return
      const targetDate = dateAtPoint(event.clientX, event.clientY)
      setDragging(null)
      if (!targetDate || targetDate === current.entry.date) return
      try {
        await editCalendarEntry(owner, current.entry, { action: 'move', date: targetDate })
        await client.invalidateQueries({ queryKey: calendarKey(owner) })
      } catch (error) {
        setStartError((error as Error).message)
      }
    }
    function pointerCancel(event: globalThis.PointerEvent) {
      if (draggingRef.current?.pointerId === event.pointerId) setDragging(null)
    }
    window.addEventListener('pointermove', pointerMove, { passive: false })
    window.addEventListener('pointerup', pointerUp)
    window.addEventListener('pointercancel', pointerCancel)
    return () => {
      window.removeEventListener('pointermove', pointerMove)
      window.removeEventListener('pointerup', pointerUp)
      window.removeEventListener('pointercancel', pointerCancel)
      dragGhostRef.current?.remove()
      dragGhostRef.current = null
    }
  }, [activePointerId, owner, client])

  function beginLongPressMove(entry: CalendarEntry, pointerId: number, x: number, y: number, card: HTMLElement) {
    setNotice('')
    setStartError('')
    setDragging({ entry, pointerId, targetDate: null })
    const ghost = card.cloneNode(true) as HTMLElement
    const bounds = card.getBoundingClientRect()
    ghost.removeAttribute('data-dragging')
    ghost.setAttribute('aria-hidden', 'true')
    ghost.dataset.dragGhost = 'true'
    ghost.style.width = `${bounds.width}px`
    ghost.style.left = `${x}px`
    ghost.style.top = `${y}px`
    document.body.append(ghost)
    dragGhostRef.current = ghost
  }

  function chooseCalendarAction(item: HTMLElement, open: () => void) {
    const menu = item.closest('details')
    menu?.removeAttribute('open')
    // The dialog returns focus to what had it when it opened, so leave focus on the visible menu button.
    menu?.querySelector('summary')?.focus()
    open()
  }

  function navigate(date: string) {
    if (isCalendarMonday(date)) setParams({ week: date })
  }
  function done(message: string, date?: string) {
    setDialog(null)
    setNotice(message)
    if (date) navigate(mondayOf(date))
  }

  async function start(entry: CalendarEntry, definition: WorkoutDocument) {
    setStarting(true)
    setStartError('')
    try {
      await prepareCalendarWorkout(owner, entry, definition, profile.values)
      navigateTo('/training')
    } catch (error) {
      setStartError((error as Error).message)
    } finally {
      setStarting(false)
    }
  }

  return (
    <section className="calendar-page" aria-labelledby="calendar-title">
      <header className="calendar-page__header">
        <h1 id="calendar-title">Training calendar</h1>
        <div className="calendar-page__actions">
          <button type="button" className="primary-button" onClick={() => setDialog({ add: days.includes(today) ? today : week })}>
            <span aria-hidden="true">+ </span>Add workout
          </button>
          <details className="calendar-page__menu">
            <summary aria-label="Calendar actions" title="Calendar actions"><span aria-hidden="true">⋯</span></summary>
            <div className="calendar-page__menu-items" role="menu" aria-label="Calendar actions">
              {activePlans.length > 0 && <button type="button" role="menuitem"
                onClick={(event) => chooseCalendarAction(event.currentTarget, () => setDialog('break'))}>
                <SubscriptionIcon name="calendarPause" />Plan a break
              </button>}
              <button type="button" role="menuitem"
                onClick={(event) => chooseCalendarAction(event.currentTarget, () => setSubscriptionOpen(true))}>
                <SubscriptionIcon name="calendarAdd" />Subscribe to calendar
              </button>
            </div>
          </details>
        </div>
      </header>
      <nav className="calendar-week-nav" aria-label="Calendar week">
        <button type="button" className="secondary-button" aria-label="Previous week"
          onClick={() => navigate(addCalendarDays(week, -7))}>‹</button>
        <h2>{weekTitle}</h2>
        <button type="button" className="secondary-button" aria-label="Next week"
          onClick={() => navigate(addCalendarDays(week, 7))}>›</button>
        <button type="button" className="secondary-button" onClick={() => navigate(mondayOf(today))}>This week</button>
      </nav>
      <div role="status">{notice}</div>
      {startError && <p className="account-error" role="alert">{startError}</p>}
      {calendar.isPending && <p role="status">Loading the calendar…</p>}
      {calendar.error && (
        <div role="alert">
          <p>{calendar.error.message}</p>
          <button type="button" className="secondary-button" onClick={() => void calendar.refetch()}>Try again</button>
        </div>
      )}
      {calendar.data && (
        <>
          {visiblePlans.map((plan) => {
            const index = planWeekIndex(plan.startDate, week)
            const focus = plan.weekFocuses[index]
            return <section className="calendar-plan-banner" key={plan.id} aria-label={`Training plan ${plan.name}`}>
              <span className="calendar-plan-banner__label">Following training plan</span>
              <h2>{plan.name}</h2>
              <div className="calendar-plan-banner__details">
                <span>Week {index + 1}</span>
                {focus && <span>This week focuses on {workoutFocusLabel(focus)}</span>}
                <Link to="/plans">Manage plan</Link>
              </div>
            </section>
          })}
          <div className="calendar-week">
            {days.map((date) => {
              const entries = calendar.data.entries.filter((item) => item.date === date)
              const rides = (calendar.data.rides ?? []).filter((item) => item.date === date)
              return (
                <section key={date} className="calendar-day" aria-label={displayDate(date, {
                  weekday: 'long', month: 'long', day: 'numeric',
                })} data-calendar-date={date} data-today={date === today || undefined}
                  data-drop-target={dragging?.targetDate === date || undefined}>
                  <h3><time dateTime={date}>
                    <span>{displayDate(date, { weekday: 'long' })}</span>
                    <span>{displayDate(date, { day: 'numeric', month: 'short' })}</span>
                  </time></h3>
                  {entries.length === 0 && rides.length === 0 && <div className="calendar-day__rest">
                    <svg aria-hidden="true" viewBox="0 0 64 64">
                      <path d="M15 38h30l5 8H23l-8-8Zm4 0V25c0-3 2-5 5-5h7v18m-12 8-3 7m24-7 3 7m-13-15h14c4 0 7 3 7 7v1" />
                      <path d="M43 13h7l-6 7h7M34 9h6l-5 6h6" />
                    </svg>
                    <strong>Rest day</strong>
                    <span>No workout scheduled</span>
                  </div>}
                  {entries.length === 0 && date >= today && <button type="button" className="calendar-day__add" onClick={() => setDialog({ add: date })}
                    aria-label={`Add workout on ${displayDate(date, { weekday: 'long', month: 'long', day: 'numeric' })}`}>
                    <span aria-hidden="true">+</span>
                    <span>Add workout</span>
                  </button>}
                  {entries.map((entry) => {
                    const definition = entry.profileKey === null ? undefined : calendar.data.profiles[entry.profileKey]
                    return <EntryCard key={entry.id} entry={entry}
                      profile={definition} ftp={profile.values.ftpWatts}
                      onLongPressMove={beginLongPressMove} dragging={dragging?.entry.id === entry.id}
                      onEdit={(action, restoreOriginal) => setDialog({ edit: entry.id, action, restoreOriginal })} starting={starting}
                      onStart={date <= today && definition && entry.workout.kind !== 'outdoor' && entry.status === 'scheduled'
                        ? () => void start(entry, definition) : undefined}
                      onStartEarly={date > today && definition && entry.workout.kind !== 'outdoor' && entry.status === 'scheduled'
                        ? () => void start(entry, definition) : undefined} />
                  })}
                  {rides.map((ride) => <RideCard key={ride.id} ride={ride} />)}
                </section>
              )
            })}
          </div>
          <WeekSummary {...calendar.data.summary} originalPlanWeeks={calendar.data.originalPlanWeeks} />
        </>
      )}
      {dialog && typeof dialog === 'object' && 'add' in dialog && <CalendarDialog title="Add workout" onClose={() => setDialog(null)}>
        <AddWorkoutForm owner={owner} defaultDate={dialog.add}
          onDone={(date) => done('Workout added to your calendar.', date)} />
      </CalendarDialog>}
      {dialog === 'break' && activePlans.length > 0 && <CalendarDialog title="Plan a break" onClose={() => setDialog(null)}>
        <BreakForm owner={owner} plans={activePlans} defaultDate={days.includes(today) ? today : week}
          onDone={() => done('Break applied to the training plan.')} />
      </CalendarDialog>}
      {subscriptionOpen && <CalendarSubscriptionDialog owner={owner} onClose={() => setSubscriptionOpen(false)} />}
      {editing && editDialog && <CalendarDialog
        title={`${editDialog.action === 'remove' ? (editing.planId ? 'Skip' : 'Remove') : editDialog.restoreOriginal ? 'Restore original' : editDialog.action === 'replace' ? 'Replace' : editDialog.action === 'swap' ? 'Swap' : 'Move'} ${scheduleName(editing.workout.name)}`}
        onClose={() => setDialog(null)}>
        <EditEntryForm key={`${editing.id}-${editDialog.action}-${editDialog.restoreOriginal}`} owner={owner} entry={editing}
          initialAction={editDialog.action} restoreOriginal={editDialog.restoreOriginal}
          onDone={() => done(editDialog.action === 'remove' && editing.planId ? 'Workout skipped.' : 'Calendar updated.')} />
      </CalendarDialog>}
    </section>
  )
}
