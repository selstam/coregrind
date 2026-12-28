import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDuration } from '@coregrind/workout-core'
import {
  addCalendarWorkout, calendarKey, calendarWeekKey, confirmCalendarBreak,
  changeCalendarSubscription, editCalendarEntry, fetchCalendarSubscription, fetchCalendarWeek, fetchCalendarWorkouts, fetchReplacementWorkouts, previewCalendarBreak,
  type ActivatedPlan, type BreakPreview, type BreakRange, type CalendarEntry, type WorkoutChoice,
} from '../../api/calendar'
import { displayDate, mondayOf } from './calendarDates'
import { workoutFocusLabel } from '../workouts/workoutFocus'
import { scheduleName } from './scheduleName'
import { SubscriptionIcon } from './SubscriptionIcons'
import appleLogo from '../../assets/calendar/apple.svg'
import googleCalendarLogo from '../../assets/calendar/google-calendar.svg'
import outlookLogo from '../../assets/calendar/outlook.svg'

export function CalendarDialog({
  title, onClose, children, closeButton = true, className, icon, subtitle,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  /** Leave out the header Close button when the dialog's own actions include a cancel. Escape still closes it. */
  closeButton?: boolean
  className?: string
  /** With an icon, the header shows it beside the title and subtitle, and Close becomes a cross. */
  icon?: ReactNode
  subtitle?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return (
    <dialog
      className={className ? `calendar-dialog ${className}` : 'calendar-dialog'}
      aria-labelledby={id}
      ref={ref}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <header className="calendar-dialog__header">
        {icon ? <div className="calendar-dialog__heading">
          <span className="calendar-dialog__icon">{icon}</span>
          <div>
            <h2 id={id}>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
        </div> : <h2 id={id}>{title}</h2>}
        {closeButton && (icon
          ? <button type="button" className="calendar-dialog__close" aria-label="Close" onClick={onClose}><SubscriptionIcon name="close" /></button>
          : <button type="button" className="secondary-button" onClick={onClose}>Close</button>)}
      </header>
      {children}
    </dialog>
  )
}

const calendarApps: { name: string; logo: string; steps: string[]; link?: { href: string; label: string } }[] = [
  {
    name: 'Google Calendar', logo: googleCalendarLogo,
    steps: ['Open Google Calendar in your browser.', 'Next to Other calendars, click +.', 'Select From URL and paste your subscription URL.'],
    link: { href: 'https://calendar.google.com/', label: 'Open Google Calendar' },
  },
  {
    name: 'Microsoft Outlook', logo: outlookLogo,
    steps: ['Open your Outlook calendar.', 'Select Add calendar → Subscribe from web.', 'Paste your subscription URL and save.'],
  },
  {
    name: 'Apple Calendar', logo: appleLogo,
    steps: ['Open Calendar on your Mac.', 'Select File → New Calendar Subscription.', 'Paste your subscription URL and subscribe.'],
  },
]

export function CalendarSubscriptionDialog({ owner, onClose }: { owner: string; onClose: () => void }) {
  const client = useQueryClient()
  const queryKey = [...calendarKey(owner), 'subscription'] as const
  const subscription = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchCalendarSubscription(signal),
    retry: false,
    staleTime: 0,
    gcTime: 0,
  })
  const [confirm, setConfirm] = useState<'regenerate' | 'disable' | null>(null)
  const [feedback, setFeedback] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const urlId = useId()
  const appsId = useId()
  const change = useMutation({
    mutationFn: (action: 'enable' | 'regenerate' | 'disable') => changeCalendarSubscription(owner, action),
    onSuccess: (value, action) => {
      client.setQueryData(queryKey, value)
      setConfirm(null)
      setFeedback(action === 'disable' ? 'Calendar subscription disabled.' :
        action === 'regenerate' ? 'Subscription URL regenerated. Update the external calendar app.' : '')
    },
  })
  async function copyUrl() {
    const url = subscription.data?.url
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      setFeedback('Calendar subscription URL copied.')
    } catch {
      input.current?.focus()
      input.current?.select()
      setFeedback('Copy the selected subscription URL.')
    }
  }
  const enabled = subscription.data?.enabled === true
  const url = subscription.data?.url
  return <CalendarDialog title="Subscribe to calendar" subtitle="Keep your training schedule in sync."
    icon={<SubscriptionIcon name="calendarAdd" />} className="calendar-subscription" onClose={onClose}>
    {subscription.isPending && <p role="status">Loading subscription status…</p>}
    {subscription.error && <p className="studio-error" role="alert">{subscription.error.message}</p>}
    {subscription.data && <>
      <div className="calendar-subscription__status" data-enabled={enabled}>
        <SubscriptionIcon name={enabled ? 'check' : 'off'} />
        <div role="status">
          <h3>Calendar subscription</h3>
          <p>{!enabled ? 'Enable it to get a private link for your calendar app.'
            : url ? 'Your calendar feed is ready to use.' : 'Your calendar feed is enabled.'}</p>
        </div>
        <span className="calendar-subscription__badge">{enabled ? 'Active' : 'Off'}</span>
      </div>
      {enabled && !url && <p className="studio-error" role="alert">
        The subscription URL cannot be displayed. Regenerate it to get a new one; if that fails, ask the server administrator to check the server’s public URL.
      </p>}
      <div className="calendar-subscription__link">
        {url && <>
          <label htmlFor={urlId}>Subscription URL</label>
          <div className="calendar-subscription__url">
            <input id={urlId} ref={input} type="url" readOnly value={url} onFocus={(event) => event.currentTarget.select()} />
            <button type="button" className="primary-button" onClick={() => void copyUrl()}>
              <SubscriptionIcon name="copy" />Copy URL
            </button>
          </div>
        </>}
        <p className="calendar-subscription__privacy">
          <SubscriptionIcon name="lock" />Keep this link private. Anyone with the URL can view your training calendar.
        </p>
        {!enabled && <button type="button" className="primary-button" disabled={change.isPending}
          onClick={() => change.mutate('enable')}>Enable subscription</button>}
        {feedback && <p role="status">{feedback}</p>}
      </div>
      {url && <section className="calendar-subscription__apps" aria-labelledby={appsId}>
        <h3 id={appsId}>Add to your calendar app</h3>
        {calendarApps.map((app) => <details key={app.name}>
          <summary><img src={app.logo} alt="" width="28" height="28" />{app.name}<SubscriptionIcon name="chevron" /></summary>
          <div className="calendar-subscription__steps">
            <ol>{app.steps.map((step) => <li key={step}>{step}</li>)}</ol>
            {app.link && <a href={app.link.href} target="_blank" rel="noopener noreferrer">
              {app.link.label}<SubscriptionIcon name="external" />
            </a>}
          </div>
        </details>)}
      </section>}
      <div className="calendar-subscription__note">
        <h3><SubscriptionIcon name="info" />Good to know</h3>
        <p>Workouts appear as all-day events without blocking your availability. Changes may take some time to appear, depending on your calendar app.</p>
      </div>
      {enabled && <div className="calendar-subscription__actions">
        <button type="button" disabled={change.isPending} onClick={() => setConfirm('regenerate')}>
          <SubscriptionIcon name="refresh" />Regenerate URL
        </button>
        <button type="button" className="calendar-subscription__disable" disabled={change.isPending} onClick={() => setConfirm('disable')}>
          <SubscriptionIcon name="disable" />Disable subscription
        </button>
      </div>}
      {confirm && <div className="calendar-subscription__confirm">
        <p>{confirm === 'regenerate'
          ? 'The current URL will stop working. Update every external calendar app with the new URL.'
          : 'The current URL will stop working. External apps may keep data they already fetched.'}</p>
        <button type="button" className="primary-button" disabled={change.isPending} onClick={() => change.mutate(confirm)}>
          {confirm === 'regenerate' ? 'Confirm regeneration' : 'Confirm disable'}
        </button>
        <button type="button" className="secondary-button" disabled={change.isPending} onClick={() => setConfirm(null)}>Cancel</button>
      </div>}
      {change.error && <p className="studio-error" role="alert">{change.error.message}</p>}
      {feedback && <p role="status">{feedback}</p>}
    </>}
  </CalendarDialog>
}

function useCalendarSave<T>(owner: string, commit: () => Promise<T>, done: () => void) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: commit,
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: calendarKey(owner) })
      done()
    },
    onError: () => { void client.invalidateQueries({ queryKey: calendarKey(owner) }) },
  })
}

function ErrorMessage({ error }: { error: Error | null }) {
  return error ? <p className="studio-error" role="alert">{error.message}</p> : null
}

export function WorkoutPicker({ owner, onChange, entry }: {
  owner: string; onChange: (choice: WorkoutChoice | null) => void; entry?: CalendarEntry
}) {
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState('')
  const [searchAll, setSearchAll] = useState(false)
  const target = !searchAll && entry?.workout.focus ? entry : null
  const query = useQuery({
    queryKey: target
      ? [...calendarKey(owner), 'replacements', target.id, target.revision]
      : [...calendarKey(owner), 'workouts', search],
    queryFn: ({ signal }) => target
      ? fetchReplacementWorkouts(target, signal)
      : fetchCalendarWorkouts(search, signal),
  })
  const options = query.data ?? []
  const key = (option: WorkoutChoice) => `${option.kind}/${option.id}/${option.version}`
  return (
    <>
      {entry?.workout.focus && (
        <button type="button" className="secondary-button" onClick={() => {
          setSearchAll(!searchAll)
          setSelected('')
          onChange(null)
        }}>
          {target ? 'Search all workouts' : 'Back to same-focus suggestions'}
        </button>
      )}
      {!target && (
        <label>
          Find a workout
          <input type="search" maxLength={160} value={search} onChange={(event) => {
            setSearch(event.target.value)
            setSelected('')
            onChange(null)
          }} />
        </label>
      )}
      <label>
        {target ? `${workoutFocusLabel(target.workout.focus!)} suggestions` : 'Workout'}
        <select value={selected} onChange={(event) => {
          setSelected(event.target.value)
          onChange(options.find((item) => key(item) === event.target.value) ?? null)
        }} required>
          <option value="">Choose a workout</option>
          {options.map((item) => (
            <option key={key(item)} value={key(item)}>
              {scheduleName(item.name)} · {formatDuration(item.durationSeconds)}
              {!target && item.focus && ` · ${workoutFocusLabel(item.focus)}`}
              {item.estimatedTss !== null && ` · ${Math.round(item.estimatedTss)} est. TSS`}
              {' · '}{item.kind === 'hub' ? `Hub v${item.version}` : 'My Workouts'}
            </option>
          ))}
        </select>
      </label>
      {query.isPending && <p role="status">Loading workouts…</p>}
      {query.isSuccess && options.length === 0 && <p role="status">
        {target ? 'No other local workouts share this focus.' : 'No matching workouts.'}
      </p>}
      <ErrorMessage error={query.error} />
    </>
  )
}

export function AddWorkoutForm({ owner, defaultDate, onDone }: {
  owner: string; defaultDate: string; onDone: (date: string) => void
}) {
  const [date, setDate] = useState(defaultDate)
  const [choice, setChoice] = useState<WorkoutChoice | null>(null)
  const [entryId] = useState(() => crypto.randomUUID())
  const save = useCalendarSave(owner, () => addCalendarWorkout(owner, entryId, date, choice!), () => onDone(date))
  return (
    <form className="calendar-form" onSubmit={(event) => {
      event.preventDefault()
      if (date && choice) save.mutate()
    }}>
      <WorkoutPicker owner={owner} onChange={setChoice} />
      <label>Date <input required type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
      <ErrorMessage error={save.error} />
      <button type="submit" className="primary-button" disabled={!date || !choice || save.isPending}>Add workout</button>
    </form>
  )
}

export function EditEntryForm({ owner, entry, onDone, initialAction, restoreOriginal = false }: {
  owner: string; entry: CalendarEntry; onDone: () => void
  initialAction: 'move' | 'swap' | 'replace' | 'remove'
  restoreOriginal?: boolean
}) {
  const [action] = useState(initialAction)
  const [date, setDate] = useState(entry.date)
  const [other, setOther] = useState('')
  const [choice, setChoice] = useState<WorkoutChoice | null>(null)
  const [replacement, setReplacement] = useState<'workout' | 'outdoor' | 'original'>(restoreOriginal ? 'original' : 'workout')
  const week = date ? mondayOf(date) : ''
  const query = useQuery({
    queryKey: calendarWeekKey(owner, week),
    queryFn: ({ signal }) => fetchCalendarWeek(week, signal),
    enabled: action === 'swap' && Boolean(week),
  })
  const partners = query.data?.entries.filter((item) => item.date === date && item.id !== entry.id &&
    item.status === 'scheduled') ?? []
  const partner = partners.find((item) => item.id === other)
  const save = useCalendarSave(owner, async () => {
    switch (action) {
      case 'move': return editCalendarEntry(owner, entry, { action, date })
      case 'swap': return editCalendarEntry(owner, entry, { action, otherId: partner!.id, otherRevision: partner!.revision })
      case 'remove': return editCalendarEntry(owner, entry, { action })
      case 'replace':
        return editCalendarEntry(owner, entry, { action, workout: replacement === 'workout' ? choice
          : replacement === 'outdoor' ? { kind: 'outdoor' } : null })
    }
  }, onDone)
  const available = !save.isPending && (action !== 'move' || Boolean(date)) &&
    (action !== 'swap' || Boolean(partner)) && (action !== 'replace' || restoreOriginal || replacement !== 'workout' || Boolean(choice))
  const removeLabel = entry.planId ? 'Skip workout' : 'Remove workout'
  return (
    <form className="calendar-form" onSubmit={(event) => {
      event.preventDefault()
      if (available) save.mutate()
    }}>
      {(action === 'move' || action === 'swap') && (
        <label>{action === 'move' ? 'New date' : 'Date of other workout'}
          <input required type="date" value={date} onChange={(event) => {
            setDate(event.target.value)
            setOther('')
          }} />
        </label>
      )}
      {action === 'swap' && (
        <>
          <label>
            Other workout
            <select required value={other} onChange={(event) => setOther(event.target.value)}>
              <option value="">Choose a scheduled workout</option>
              {partners.map((item) => <option key={item.id} value={item.id}>{scheduleName(item.workout.name)}</option>)}
            </select>
          </label>
          {query.isSuccess && partners.length === 0 && <p>No other scheduled workouts on this day.</p>}
          <ErrorMessage error={query.error} />
        </>
      )}
      {action === 'replace' && (
        <>
          {restoreOriginal ? <p>Restore <strong>{scheduleName(entry.originalWorkout.name)}</strong> as this calendar workout.</p> : (
            <>
              <label>
                Replacement
                <select value={replacement} onChange={(event) => {
                  const value = event.target.value
                  if (value === 'workout' || value === 'outdoor' || value === 'original') setReplacement(value)
                  setChoice(null)
                }}>
                  <option value="workout">Another workout</option>
                  <option value="outdoor">Outdoor ride</option>
                  {entry.isReplacement && <option value="original">Restore original workout</option>}
                </select>
              </label>
              {replacement === 'workout' && <WorkoutPicker owner={owner} onChange={setChoice} entry={entry} />}
            </>
          )}
        </>
      )}
      {action === 'remove' && (
        <p>{entry.planId
          ? 'This workout will stay in the calendar as skipped.'
          : 'This workout will be removed from your schedule.'}</p>
      )}
      <ErrorMessage error={save.error} />
      <button type="submit" className="primary-button" disabled={!available}>
        {action === 'remove' ? removeLabel : action === 'move' ? 'Move workout' :
          action === 'swap' ? 'Swap workouts' : restoreOriginal || replacement === 'original' ? 'Restore original' : 'Save replacement'}
      </button>
    </form>
  )
}

const shortDate = (date: string) => displayDate(date, { weekday: 'short', day: 'numeric', month: 'short' })

export function BreakForm({ owner, plans, defaultDate, onDone }: {
  owner: string; plans: ActivatedPlan[]; defaultDate: string; onDone: () => void
}) {
  const [planId, setPlanId] = useState(plans[0]?.id ?? '')
  const [range, setRange] = useState<BreakRange>({ from: defaultDate, through: defaultDate, action: 'shift' })
  const [preview, setPreview] = useState<BreakPreview | null>(null)
  const previewRequest = useMutation({
    mutationFn: () => previewCalendarBreak(owner, planId, range),
    onSuccess: setPreview,
  })
  const confirm = useCalendarSave(owner, () => confirmCalendarBreak(owner, planId, range, preview!.previewToken), onDone)
  const busy = previewRequest.isPending || confirm.isPending
  function reset() {
    setPreview(null)
    previewRequest.reset()
    confirm.reset()
  }
  function change(update: Partial<BreakRange>) {
    setRange((current) => ({ ...current, ...update }))
    reset()
  }
  return (
    <form className="calendar-form" onSubmit={(event) => {
      event.preventDefault()
      if (range.from && range.through >= range.from) {
        setPreview(null)
        confirm.reset()
        previewRequest.mutate()
      }
    }}>
      <fieldset disabled={busy}>
        {plans.length > 1 && <label>Training plan
          <select value={planId} onChange={(event) => { setPlanId(event.target.value); reset() }}>
            {plans.map((plan) => <option value={plan.id} key={plan.id}>{plan.name} · {shortDate(plan.startDate)}</option>)}
          </select>
        </label>}
        <div className="calendar-form__dates">
          <label>First day off <input type="date" required value={range.from}
            onChange={(event) => change({ from: event.target.value })} /></label>
          <label>Last day off <input type="date" required min={range.from} value={range.through}
            onChange={(event) => change({ through: event.target.value })} /></label>
        </div>
        <label>What should happen to the plan?
          <select value={range.action} onChange={(event) => change({ action: event.target.value === 'skip' ? 'skip' : 'shift' })}>
            <option value="shift">Shift the remaining plan forward</option>
            <option value="skip">Skip sessions during the break</option>
          </select>
        </label>
        <button type="submit" className="secondary-button" disabled={!range.from || !range.through || range.through < range.from}>
          Preview break
        </button>
      </fieldset>
      <ErrorMessage error={previewRequest.error ?? confirm.error} />
      {preview && (
        <section className="calendar-break-preview" aria-label="Break preview" aria-live="polite">
          <h3>{preview.days} {preview.days === 1 ? 'day' : 'days'} off</h3>
          {preview.changes.length === 0 ? <p>No scheduled sessions are affected.</p> : (
            <ul>{preview.changes.map((item) => (
              <li key={item.id}>
                <strong>{item.workout}</strong>{' · '}{shortDate(item.from)}
                {item.to ? <> → {shortDate(item.to)}</> : ' · Skip'}
              </li>
            ))}</ul>
          )}
          {preview.overlaps.length > 0 && (
            <>
              <h3>Multiple workouts on the same day</h3>
              <ul>{preview.overlaps.map((overlap) => (
                <li key={overlap.date}>
                  <strong>{shortDate(overlap.date)}</strong>{' · '}
                  {overlap.entries.map((entry) => entry.workout).join(', ')}
                </li>
              ))}</ul>
            </>
          )}
          {preview.changes.length > 0 && <button type="button" className="primary-button" disabled={busy || confirm.isError}
            onClick={() => confirm.mutate()}>Confirm break</button>}
        </section>
      )}
    </form>
  )
}
